import {
  Outlet,
  createRootRoute,
  redirect,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, setUnauthorizedHandler } from "./api/client.js";
import { Shell } from "./components/Shell.js";
import { useLiveEvents } from "./lib/live.js";
import { sessionIdentity, watchSessionIdentity } from "./lib/session.js";
import { Board } from "./pages/Board.js";
import { Inbox } from "./pages/Inbox.js";
import { SignIn } from "./pages/SignIn.js";

/**
 * Places past the Board and the Inbox load when first opened, so the first screen does not wait for
 * the Plant's scenes, the file viewers or the admin pages (each becomes its own chunk in the build).
 */
const Chat = lazyRouteComponent(() => import("./pages/Chat.js"), "Chat");
const ControlRoom = lazyRouteComponent(() => import("./pages/ControlRoom.js"), "ControlRoom");
const Explore = lazyRouteComponent(() => import("./pages/Explore.js"), "Explore");
const CardView = lazyRouteComponent(() => import("./features/card/CardView.js"), "CardView");
const Packages = lazyRouteComponent(() => import("./pages/Packages.js"), "Packages");
const Policies = lazyRouteComponent(() => import("./pages/Policies.js"), "Policies");
const DecisionLogPage = lazyRouteComponent(() => import("./features/decisions/DecisionLogPage.js"), "DecisionLogPage");
const Records = lazyRouteComponent(() => import("./pages/Records.js"), "Records");
const Registers = lazyRouteComponent(() => import("./pages/Registers.js"), "Registers");
const AgentsRoster = lazyRouteComponent(() => import("./pages/AgentsRoster.js"), "AgentsRoster");
const Today = lazyRouteComponent(() => import("./pages/Today.js"), "Today");
const Usage = lazyRouteComponent(() => import("./pages/Usage.js"), "Usage");
const Setup = lazyRouteComponent(() => import("./pages/Setup.js"), "Setup");
const Workflow = lazyRouteComponent(() => import("./pages/Workflow.js"), "Workflow");
const Terminals = lazyRouteComponent(() => import("./pages/Terminals.js"), "Terminals");
const TerminalPage = lazyRouteComponent(() => import("./pages/Terminals.js"), "TerminalPage");
const RepoTerminalPage = lazyRouteComponent(() => import("./pages/Terminals.js"), "RepoTerminalPage");
const TerminalWorkPage = lazyRouteComponent(() => import("./pages/Terminals.js"), "TerminalWorkPage");
const CasePage = lazyRouteComponent(() => import("./features/case/CasePage.js"), "CasePage");
const PlantPlace = lazyRouteComponent(() => import("./pages/OfficePlace.js").then((m) => ({ PlantPlace: () => <m.OfficePlace view="office" /> })), "PlantPlace");
const FloorPlace = lazyRouteComponent(() => import("./pages/OfficePlace.js").then((m) => ({ FloorPlace: () => <m.OfficePlace view="floor" /> })), "FloorPlace");

/**
 * Decides between the sign-in page and the app from the session query. Exported so tests can drive
 * the real gate without the whole route tree.
 *
 * Any change of the signed-in identity, however it arrives (this tab signing in or out, or a refetch
 * that finds another tab signed someone else in), runs one transition (lib/session.ts), and the
 * subtree is keyed by identity, so a change remounts it and drops component state such as editor
 * drafts and the ETags they carry.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  useEffect(() => watchSessionIdentity(qc), [qc]);
  useEffect(() => {
    setUnauthorizedHandler(() => {
      void qc.invalidateQueries({ queryKey: ["session"] });
    });
    return () => setUnauthorizedHandler(undefined);
  }, [qc]);
  const session = useQuery({ queryKey: ["session"], queryFn: api.session });
  const signedIn = session.data?.signed_in === true;
  useLiveEvents(signedIn);
  if (session.isLoading && session.data === undefined) return <p className="muted center">Loading</p>;
  if (session.data === undefined) {
    return (
      <main className="signin">
        <p role="alert" className="error">
          Control Rod is not answering. Start it again with controlrod restart, then press Retry.
        </p>
        <button type="button" className="btn" onClick={() => void session.refetch()}>
          Retry
        </button>
      </main>
    );
  }
  const identity = sessionIdentity(session.data);
  if (!signedIn) return <SignIn key={identity} session={session.data} />;
  return (
    <Shell key={identity} session={session.data}>
      {children}
    </Shell>
  );
}

function Root() {
  return (
    <SessionGate>
      <Outlet />
    </SessionGate>
  );
}

const rootRoute = createRootRoute({ component: Root });

/** The places (specification 12). "/" is the board; "/board" is its old address. The Inbox stays at /inbox. "/office" is the Plant's old address. */
const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: "/", component: Board }),
  createRoute({ getParentRoute: () => rootRoute, path: "/code", beforeLoad: () => { throw redirect({ to: "/" }); } }),
  createRoute({ getParentRoute: () => rootRoute, path: "/chat", component: Chat }),
  createRoute({ getParentRoute: () => rootRoute, path: "/chat/$threadId", component: Chat }),
  createRoute({ getParentRoute: () => rootRoute, path: "/inbox", component: Inbox }),
  createRoute({ getParentRoute: () => rootRoute, path: "/plant", component: PlantPlace }),
  // The office became the Plant; its old address (the shell's SCRAM banner and the floor link to it) still arrives.
  createRoute({ getParentRoute: () => rootRoute, path: "/office", beforeLoad: () => { throw redirect({ to: "/plant" }); } }),
  createRoute({ getParentRoute: () => rootRoute, path: "/floor", component: FloorPlace }),
  createRoute({ getParentRoute: () => rootRoute, path: "/board", beforeLoad: () => { throw redirect({ to: "/" }); } }),
  createRoute({ getParentRoute: () => rootRoute, path: "/packages", component: Packages }),
  createRoute({ getParentRoute: () => rootRoute, path: "/registers", component: Registers }),
  createRoute({ getParentRoute: () => rootRoute, path: "/snapshots", component: Explore }),
  createRoute({ getParentRoute: () => rootRoute, path: "/explore", beforeLoad: () => { throw redirect({ to: "/snapshots" }); } }),
  createRoute({ getParentRoute: () => rootRoute, path: "/today", component: Today }),
  createRoute({ getParentRoute: () => rootRoute, path: "/setup", component: Setup }),
  createRoute({ getParentRoute: () => rootRoute, path: "/workflow", component: Workflow }),
  createRoute({ getParentRoute: () => rootRoute, path: "/agents", component: AgentsRoster }),
  // The Roster and Provider CLIs became one Agents roster; their details sit under its Advanced section.
  createRoute({ getParentRoute: () => rootRoute, path: "/roster", beforeLoad: () => { throw redirect({ to: "/agents" }); } }),
  createRoute({ getParentRoute: () => rootRoute, path: "/usage", component: Usage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/control-room", component: ControlRoom }),
  createRoute({ getParentRoute: () => rootRoute, path: "/terminals", component: Terminals }),
  createRoute({ getParentRoute: () => rootRoute, path: "/decisions", component: DecisionLogPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/records", component: Records }),
  createRoute({ getParentRoute: () => rootRoute, path: "/policies", component: Policies }),
  createRoute({ getParentRoute: () => rootRoute, path: "/settings/subscriptions", beforeLoad: () => { throw redirect({ to: "/agents" }); } }),
];

const packageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/packages/$id",
  component: function PackageRoute() {
    const { id } = packageRoute.useParams();
    return <CardView id={id} />;
  },
});

/** The case view, a preview beside the package page (plan task 3.4). */
const caseRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/packages/$id/case",
  component: function CaseRoute() {
    const { id } = caseRoute.useParams();
    return <CasePage id={id} />;
  },
});

/** A card's terminal on a page of its own (the full window). */
const terminalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/packages/$id/terminal",
  component: function TerminalRoute() {
    const { id } = terminalRoute.useParams();
    return <TerminalPage id={id} />;
  },
});

/** A repository's shell with no card, on a page of its own (opened from the Terminals page). */
const repoTerminalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/terminals/repo",
  validateSearch: (search: Record<string, unknown>) => ({ path: typeof search["path"] === "string" ? search["path"] : "" }),
  component: function RepoTerminalRoute() {
    const { path } = repoTerminalRoute.useSearch();
    return <RepoTerminalPage path={path} />;
  },
});

/** The full window with tabs and an optional second terminal: `a` and `b` name terminals (a card's id, or "repo:" and a path). */
const terminalWorkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/terminals/work",
  validateSearch: (search: Record<string, unknown>): { a: string; b?: string; dir?: "stack" } => ({
    a: typeof search["a"] === "string" ? search["a"] : "",
    ...(typeof search["b"] === "string" && search["b"] ? { b: search["b"] } : {}),
    ...(search["dir"] === "stack" ? { dir: "stack" as const } : {}),
  }),
  component: function TerminalWorkRoute() {
    const { a, b, dir } = terminalWorkRoute.useSearch();
    return <TerminalWorkPage a={a} b={b ?? ""} dir={dir ?? "side"} />;
  },
});

const routeTree = rootRoute.addChildren([...routes, packageRoute, caseRoute, terminalRoute, repoTerminalRoute, terminalWorkRoute]);

/**
 * A place's code arrives the first time it opens (the lazy chunks above). When that fetch fails, the
 * place is fine: Control Rod stopped answering, or the computer or WSL under it restarted. The
 * browsers word it differently.
 */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(message);
}

/** A place that fails to render says so inside the shell; navigation and the palette keep working. */
export function PlaceError({ error, reset }: { error: unknown; reset: () => void }) {
  if (isChunkLoadError(error)) return <StoppedAnswering />;
  return (
    <section className="panel" role="alert" aria-labelledby="place-error-title">
      <h1 id="place-error-title">This place could not be shown</h1>
      <p className="muted">{error instanceof Error ? error.message : "Something unexpected happened."}</p>
      <p className="muted small">Other places still work. Try again, or open another place from the navigation.</p>
      <button type="button" className="btn small" onClick={reset}>
        Try again
      </button>
    </section>
  );
}

/** How often the panel below asks whether Control Rod answers again. */
export const ANSWER_POLL_MS = 3000;

/**
 * A place's code could not be fetched. The panel asks Control Rod every few seconds and reloads the
 * page by itself once it answers, so the place opens without a press.
 */
const reloadPage = () => window.location.reload();

export function StoppedAnswering({ reload = reloadPage }: { reload?: () => void }) {
  useEffect(() => {
    let stopped = false;
    const timer = window.setInterval(() => {
      void fetch("/auth/session", { cache: "no-store", credentials: "same-origin" })
        .then((r) => {
          if (!stopped && r.ok) {
            stopped = true;
            window.clearInterval(timer);
            reload();
          }
        })
        .catch(() => {});
    }, ANSWER_POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [reload]);
  return (
    <section className="panel" role="alert" aria-labelledby="place-error-title">
      <h1 id="place-error-title">Control Rod stopped answering</h1>
      <p className="muted">This place loads from Control Rod the first time it opens, and Control Rod did not answer. It may have stopped, or the computer it runs on restarted.</p>
      <p className="muted small">This page reloads by itself once Control Rod answers again. Start it again if it stopped. Your work is saved.</p>
      <button type="button" className="btn small" onClick={reload}>
        Reload
      </button>
    </section>
  );
}

function PlaceNotFound() {
  return (
    <div className="place">
      <h1>Page not found</h1>
      <p className="muted">That route does not exist in Control Rod.</p>
    </div>
  );
}

export const router = createRouter({
  routeTree,
  defaultErrorComponent: PlaceError,
  defaultNotFoundComponent: PlaceNotFound,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
