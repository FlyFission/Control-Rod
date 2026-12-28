import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";
import { preparationConfig } from "./preparation/config.js";
import { subscriptionChat } from "./chat/subscriptions.js";
import { buildApp } from "./app.js";
import { hashToken, isRegistered } from "./auth.js";
import { appOrigins, relyingPartyId } from "./host-guard.js";
import { closeDb, openDb } from "./db/index.js";
import { localRoleSecrets, privateDir, privateFile } from "./db/roles.js";
import { loadTrustAnchors } from "./attestation.js";
import { PgLogTail, pgStartFailure } from "./pg-start-error.js";
import { choosePgPort } from "./pg-port.js";
import { watchDatabase } from "./pg-watch.js";
import { checkAtStart, updateNoticeFor } from "./update-notice.js";
import { questionTimeoutFrom } from "./question-timeout.js";
import { loadStackSecrets, stackSecret } from "./stack-secrets.js";
import { createShutdownController } from "./shutdown.js";

/**
 * Starts Control Rod on this machine: an embedded Postgres in ~/.controlrod/pg, the control
 * plane on port 7300, and a daemon token in ~/.controlrod/daemon.token (owner read-only).
 */
const home = process.env.CONTROLROD_HOME ?? join(homedir(), ".controlrod");
loadStackSecrets(home);
const port = Number(process.env.CONTROLROD_PORT ?? 7300);
const root = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
mkdirSync(home, { recursive: true, mode: 0o700 });
privateDir(home);
const subscriptions = await subscriptionChat(home).catch(() => {
  console.error("Subscription setup failed. Check provider selection, native Claude sign-in, Go key or ChatGPT plan access. No fallback.");
  process.exit(1);
});

/** Postgres: CONTROLROD_DATABASE_URL if set (Postgres.app, Homebrew, a server), else embedded in ~/.controlrod/pg. */
let pgServer: EmbeddedPostgres | null = null;
let activeDb: Awaited<ReturnType<typeof openDb>> | null = null;
let activeApp: ReturnType<typeof buildApp> | null = null;

const shutdownController = createShutdownController({
  cleanup: async () => {
    await activeApp?.close().catch(() => undefined);
    if (activeDb) await closeDb(activeDb).catch(() => undefined);
    await pgServer?.stop().catch(() => undefined);
  },
});

process.on("SIGINT", () => {
  void shutdownController.shutdown(0);
});
process.on("SIGTERM", () => {
  void shutdownController.shutdown(0);
});
process.on("unhandledRejection", (reason) => {
  void shutdownController.onFatalError("unhandledRejection", reason);
});
process.on("uncaughtException", (error) => {
  void shutdownController.onFatalError("uncaughtException", error);
});

// Started by `pnpm cr start`, the control plane runs in its own process group, out of reach of the
// terminal's Ctrl+C, and the launcher stops it. If the launcher is gone (killed outright), this
// process has been reparented: stop rather than run on unowned. Armed before the database starts,
// since migrations can wait on a lock; until the app is built, stopping means stopping PostgreSQL.
const launcher = Number(process.env.CONTROLROD_LAUNCHER_PID);
if (Number.isInteger(launcher) && launcher > 1) {
  setInterval(() => {
    if (process.ppid !== launcher) void shutdownController.shutdown(0);
  }, 1000).unref();
}
let dbUrl = stackSecret("CONTROLROD_DATABASE_URL") ?? "";
if (!dbUrl && process.env.CONTROLROD_EXTERNAL_DATABASE === "1") {
  // The launcher named an external database but its address was not handed over: never fall back to
  // a different, embedded database.
  console.error("\nThe external database's address did not reach the control plane. Start Control Rod again.\n");
  process.exit(1);
}
if (!dbUrl) {
  const pgPassword = privateFile(join(home, "pg.password"), () => randomBytes(24).toString("hex"));
  const pgDir = join(home, "pg");
  let pgPort: number;
  try {
    const choice = choosePgPort({ home, webPort: port, env: process.env.CONTROLROD_PG_PORT, dataExists: existsSync(join(pgDir, "PG_VERSION")) });
    pgPort = choice.port;
    if (choice.moved) console.log(choice.moved);
  } catch (error) {
    console.error(`\n${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
  // Kept so a failed start can say what PostgreSQL said, not just that it stopped.
  const pgLog = new PgLogTail();
  pgServer = new EmbeddedPostgres({
    databaseDir: pgDir,
    user: "controlrod",
    password: pgPassword,
    port: pgPort,
    persistent: true,
    onLog: (message: string) => pgLog.push(String(message)),
    onError: (message: unknown) => pgLog.push(String(message)),
  });
  if (!existsSync(join(pgDir, "PG_VERSION"))) {
    // Initialisation briefly writes the owner password to a temporary file; keep it private.
    const previous = process.umask(0o077);
    try {
      await pgServer.initialise();
    } catch (error) {
      // initdb's own output is in the error message; show it the same way as a failed start.
      pgLog.push(error instanceof Error ? error.message : String(error));
      console.error(`\n${pgStartFailure(pgDir, pgPort, pgLog.all(), error)}\n`);
      process.exit(1);
    } finally {
      process.umask(previous);
    }
  }
  // A database stopped a moment ago may still be shutting down; give it a few seconds.
  for (let attempt = 1; ; attempt++) {
    pgLog.clear();
    try {
      await pgServer.start();
      break;
    } catch (error) {
      if (attempt === 10) {
        console.error(`\n${pgStartFailure(pgDir, pgPort, pgLog.all(), error)}\n`);
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  dbUrl = `postgres://controlrod:${pgPassword}@127.0.0.1:${pgPort}/postgres`;
  // If the database dies under a running control plane, start it again rather than answer every
  // request with an error; if it will not start, exit so the launcher cleans up and says so.
  const server = pgServer;
  watchDatabase({
    child: () => (server as unknown as { process?: import("node:child_process").ChildProcess }).process,
    restart: async () => {
      pgLog.clear();
      await server.start();
    },
    stopping: () => shutdownController.stopping,
    giveUp: (error) => {
      console.error(`\n${pgStartFailure(pgDir, pgPort, pgLog.all(), error)}\n`);
      process.exit(1);
    },
  });
}
// The app reads and writes through two logins of its own (specification 10.1). An administrator of
// an external database can issue them; otherwise the app creates them, keeping their passwords here.
const readerUrl = stackSecret("CONTROLROD_DB_READER_URL");
const writerUrl = stackSecret("CONTROLROD_DB_WRITER_URL");
const roleUrls = readerUrl && writerUrl
  ? { readerUrl, writerUrl }
  : undefined;
const db = await openDb(dbUrl, roleUrls
  ? { urls: roleUrls }
  : { secrets: localRoleSecrets(join(home, "db-roles.json")), ownsCluster: pgServer !== null });
activeDb = db;

const tokenPath = join(home, "daemon.token");
const tokenTmp = `${tokenPath}.tmp.${process.pid}`;
const token = randomBytes(32).toString("base64url");
writeFileSync(tokenTmp, token, { mode: 0o600 });
chmodSync(tokenTmp, 0o600);
renameSync(tokenTmp, tokenPath);

// The command line's token (controlrod card add, controlrod cards), written the same way.
const cliTokenPath = join(home, "cli.token");
const cliTokenTmp = `${cliTokenPath}.tmp.${process.pid}`;
const cliToken = randomBytes(32).toString("base64url");
writeFileSync(cliTokenTmp, cliToken, { mode: 0o600 });
chmodSync(cliTokenTmp, 0o600);
renameSync(cliTokenTmp, cliTokenPath);

// Until the first passkey is registered, registering it needs a one-time setup code that only the
// person who started Control Rod can read: printed below and written to a file only they can open.
// Anyone else who can reach the port (another account on this machine, a proxy or tunnel in front of
// it) cannot claim the installation first. A new code each start; the file goes once a passkey exists.
const setupCodePath = join(home, "setup-code");
let setupCode: string | undefined;
if (!(await isRegistered(db))) {
  const raw = randomBytes(8).toString("hex").toUpperCase();
  setupCode = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12)}`;
  const setupTmp = `${setupCodePath}.tmp.${process.pid}`;
  writeFileSync(setupTmp, `${setupCode}\n`, { mode: 0o600 });
  chmodSync(setupTmp, 0o600);
  renameSync(setupTmp, setupCodePath);
} else {
  rmSync(setupCodePath, { force: true });
}

const origin = process.env.CONTROLROD_ORIGIN ?? `http://localhost:${port}`;
const sourceConfigPath=process.env.CONTROLROD_PREPARATION_CONFIG;
const sourceConfig=sourceConfigPath?preparationConfig(readFileSync(sourceConfigPath,"utf8")):{};
const updateNotice = updateNoticeFor(root, home, process.env.CONTROLROD_RUNNING_COMMIT);
const app = buildApp({
  ...(subscriptions ? { chat: subscriptions } : {}),
  ...sourceConfig,
  db,
  root,
  webDir: join(root, "apps", "web", "dist"),
  // The practice project's sample copy lives in Control Rod's own data folder, never in a repository.
  practiceDir: join(home, "practice"),
  updateNotice,
  ...(setupCode ? { setupCode, onSetupDone: () => rmSync(setupCodePath, { force: true }) } : {}),
  guidedPreparation: process.env.CONTROLROD_GUIDED_PREPARATION === "1",
  preparedRelease: process.env.CONTROLROD_PREPARED_RELEASE === "1",
  questionTimeoutSeconds: questionTimeoutFrom(process.env),
  auth: {
    rpID: relyingPartyId(origin, process.env),
    rpName: "Control Rod",
    origins: appOrigins(origin, process.env),
    daemonTokenHash: hashToken(token),
    cliTokenHash: hashToken(cliToken),
    trustAnchors: loadTrustAnchors(join(home, "trust-anchors")),
  },
});
activeApp = app;

await app.listen({ host: "127.0.0.1", port });
void checkAtStart(updateNotice);
console.log(`Control Rod is running at ${origin}`);
if (setupCode) console.log(`To set it up, open it and type this setup code: ${setupCode} (also saved in ${setupCodePath})`);
