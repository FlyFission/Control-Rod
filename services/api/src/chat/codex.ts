import { join } from "node:path";
import { explain, findProgram, instructions, jsonLines, workFolder } from "./cli.js";
import { ChatFailure, type Message } from "./local.js";
import { publicPage, webLink, type Part, type Seat } from "./seats.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NAME = "ChatGPT";
const SIGN_IN = "Run codex login in a terminal and sign in with ChatGPT.";
/** Everything that lets the program act on this computer. Chat only ever needs words and web search. */
const OFF = [
  "goals", "shell_tool", "unified_exec", "view_image", "apps", "plugins", "browser_use", "browser_use_external",
  "browser_use_full_cdp_access", "in_app_browser", "computer_use", "multi_agent", "image_generation", "tool_suggest",
  "skill_mcp_dependency_install", "shell_snapshot",
];
/** What a chat turn is made of. Any other kind of item means the program tried to act, so the turn ends. */
const ITEMS = new Set(["userMessage", "agentMessage", "reasoning", "webSearch", "plan", "contextCompaction"]);

const LISTS = new Set(["list_mcp_resources", "list_mcp_resource_templates"]);

/** One conversation with the program: numbered requests out, replies and notices back. */
class Line {
  private waiting = new Map<number, { resolve(v: Json): void; reject(e: Error): void }>();
  private next = 1;
  private send!: (message: object) => void;
  readonly notices: AsyncGenerator<Json>;
  constructor(program: string, helpers: string[], cwd: string, signal: AbortSignal) {
    const lines = jsonLines(
      {
        name: NAME,
        program,
        signal,
        args: [
          "app-server",
          "--stdio",
          "-c", "project_doc_max_bytes=0",
          ...helpers.flatMap((h) => ["-c", `mcp_servers.${h}.enabled=false`]),
          ...OFF.flatMap((f) => ["--disable", f]),
        ],
        talk: (send) => {
          this.send = send;
        },
      },
      cwd,
    );
    this.notices = this.read(lines);
  }
  /** Replies settle their request. Everything else is passed on. Must be read for replies to arrive. */
  private async *read(lines: AsyncGenerator<Json>): AsyncGenerator<Json> {
    try {
      for await (const m of lines) {
        const wait = typeof m.id === "number" && !m.method ? this.waiting.get(m.id) : undefined;
        if (wait) {
          this.waiting.delete(m.id);
          if (m.error) wait.reject(new ChatFailure(explain(NAME, String(m.error.message ?? ""))));
          else wait.resolve((m.result ?? {}) as Json);
        }
        yield m;
      }
    } finally {
      for (const w of this.waiting.values()) w.reject(new ChatFailure(`${NAME} stopped before it answered. Try again.`));
      this.waiting.clear();
    }
  }
  /** Sends a request and reads until its reply. Notices that arrive meanwhile belong to start-up. */
  async call(method: string, params: Json): Promise<Json> {
    const reply = this.post(method, params);
    let settled = false;
    const done = reply.finally(() => {
      settled = true;
    });
    done.catch(() => undefined);
    while (!settled) {
      const { done: ended } = await this.notices.next();
      // Let the reply that was just read settle before looking again.
      await Promise.resolve().then(() => undefined);
      if (ended) break;
    }
    return done;
  }
  post(method: string, params: Json): Promise<Json> {
    const id = this.next++;
    const reply = new Promise<Json>((resolve, reject) => this.waiting.set(id, { resolve, reject }));
    if (this.send) this.send({ id, method, params });
    else queueMicrotask(() => this.send({ id, method, params }));
    return reply;
  }
  tell(method: string) {
    this.send({ method });
  }
}

const hello = { clientInfo: { name: "control-rod", version: "1" }, capabilities: { experimentalApi: true } };

/**
 * ChatGPT, through the owner's own installed Codex and ChatGPT plan. The program reads its owner's
 * settings, which can add helpers that act on this computer. Each one is switched off by name, and the
 * question is sent only after the program confirms that none is left.
 */
export function chatGptSeat(home: string, model?: string): Seat {
  const root = join(home, "chat-work");
  let helpers: string[] | undefined;
  let answers = model ?? "";

  async function inspect(program: string, signal: AbortSignal) {
    const work = workFolder(root);
    const stop = new AbortController();
    const line = new Line(program, [], work.path, AbortSignal.any([signal, stop.signal]));
    try {
      await line.call("initialize", hello);
      line.tell("initialized");
      const account = ((await line.call("account/read", { refreshToken: false })).account ?? {}) as Json;
      const config = ((await line.call("config/read", { includeLayers: false })).config ?? {}) as Json;
      const names = Object.keys((config.mcp_servers ?? {}) as Json);
      if (!answers) {
        const list = (await line.call("model/list", {})).data as Json[] | undefined;
        answers = String(list?.find((m) => m.isDefault)?.displayName ?? "");
      }
      return { plan: account.type === "chatgpt", signedIn: !!account.type, names };
    } finally {
      stop.abort();
      await line.notices.return(undefined).catch(() => undefined);
      work.remove();
    }
  }

  return {
    id: "chatgpt",
    name: NAME,
    by: "OpenAI",
    place: "cloud",
    web: true,
    pictures: true,
    async status() {
      const program = findProgram("codex");
      if (!program) return { ready: false, note: "Install Codex on this computer, then sign in with ChatGPT." };
      const found = await inspect(program, AbortSignal.timeout(20_000)).catch(() => undefined);
      if (!found) return { ready: false, note: SIGN_IN };
      if (!found.plan)
        return { ready: false, note: found.signedIn ? "Codex uses a metered key. " + SIGN_IN : SIGN_IN };
      helpers = found.names;
      return { ready: true, ...(answers ? { model: answers } : {}) };
    },
    async *ask({ messages, web, signal }): AsyncGenerator<Part> {
      const program = findProgram("codex");
      if (!program) throw new ChatFailure("Codex is not installed on this computer.");
      if (!helpers) {
        const found = await inspect(program, signal);
        if (!found.plan) throw new ChatFailure(SIGN_IN);
        helpers = found.names;
      }
      if (helpers.some((h) => !/^[\w-]+$/.test(h)))
        throw new ChatFailure("Codex has a helper whose name Chat cannot switch off. Rename it with letters and dashes only.");
      const work = workFolder(root);
      const stop = new AbortController();
      const line = new Line(program, helpers, work.path, AbortSignal.any([signal, stop.signal]));
      try {
        await line.call("initialize", hello);
        line.tell("initialized");
        // The sign-in may have changed since the last look, so the program that gets the question is asked again.
        const account = ((await line.call("account/read", { refreshToken: false })).account ?? {}) as Json;
        if (account.type !== "chatgpt") throw new ChatFailure((account.type ? "Codex uses a metered key. " : "") + SIGN_IN);
        const started = await line.call("thread/start", {
          cwd: work.path,
          ephemeral: true,
          sandbox: "read-only",
          approvalPolicy: "never",
          baseInstructions: instructions(messages),
          ...(model ? { model } : {}),
          config: { web_search: web ? "live" : "disabled" },
        });
        const threadId = started.thread?.id as string | undefined;
        if (!threadId) throw new ChatFailure("ChatGPT did not start a conversation. Try again.");
        if (typeof started.model === "string") answers = started.model;
        const tools = (await line.call("mcpServerStatus/list", { threadId })).data;
        if (!Array.isArray(tools) || tools.some((s: Json) => Object.keys((s.tools ?? {}) as Json).length)) {
          helpers = undefined;
          throw new ChatFailure("Codex started with a helper Chat did not ask for, so the question was stopped. Try again.");
        }
        const talk = messages.filter((m) => m.role !== "system");
        const question = talk.pop();
        if (talk.length)
          await line.call("thread/inject_items", {
            threadId,
            items: talk.map((m: Message) => ({
              type: "message",
              role: m.role,
              content: [
                ...(m.images ?? []).map((i) => ({ type: "input_image", image_url: `data:${i.type};base64,${i.data}` })),
                { type: m.role === "user" ? "input_text" : "output_text", text: m.content },
              ],
            })),
          });
        const turn = line.post("turn/start", {
          threadId,
          input: [
            ...(question?.images ?? []).map((i) => ({ type: "image", url: `data:${i.type};base64,${i.data}` })),
            { type: "text", text: question?.content ?? "" },
          ],
        });
        let refused: Error | undefined;
        turn.catch((error: Error) => {
          refused = error;
        });
        let item = "";
        for await (const m of line.notices) {
          if (refused) throw refused;
          const p = (m.params ?? {}) as Json;
          if (m.method === "item/agentMessage/delta") {
            if (item && item !== p.itemId) yield { text: "\n\n" };
            item = String(p.itemId);
            yield { text: String(p.delta) };
          } else if (m.method === "item/started" || m.method === "item/completed") {
            const kind = String(p.item?.type);
            // The program's own look at an empty list of helpers. It reads nothing and changes nothing.
            if (kind === "mcpToolCall" && p.item.server === "codex" && LISTS.has(String(p.item.tool))) continue;
            if (!ITEMS.has(kind) || (kind === "webSearch" && !web))
              throw new ChatFailure("ChatGPT tried to use a tool Chat does not allow, so the answer was stopped.");
            if (kind === "webSearch") {
              const link = webLink(p.item.action?.url);
              yield { stage: link ? "ChatGPT is reading a page" : "ChatGPT is searching the web" };
              // One step can hold several pages. An opened page reports its length; a search hit or a failure does not.
              if (m.method === "item/completed")
                for (const r of Array.isArray(p.item.results) ? (p.item.results as Json[]) : []) {
                  const opened = r?.title !== "Internal Error" && /^Total lines/.test(String(r?.snippet));
                  const page = opened ? webLink(r.url, r.title) : undefined;
                  if (page && publicPage(page.url)) yield { link: page };
                }
            }
          } else if (m.method === "error" && p.willRetry !== true) {
            throw new ChatFailure(explain(NAME, String(p.error?.message ?? "")));
          } else if (m.method === "turn/completed") {
            if (p.turn?.status !== "completed")
              throw new ChatFailure(explain(NAME, String(p.turn?.error?.message ?? "")));
            return;
          } else if (m.id !== undefined && m.method) {
            // The program is asking for permission to do something. Chat never grants any.
            throw new ChatFailure("ChatGPT asked to act on this computer, so the answer was stopped.");
          }
        }
        signal.throwIfAborted();
        throw new ChatFailure("ChatGPT did not finish. Try again.");
      } finally {
        stop.abort();
        await line.notices.return(undefined).catch(() => undefined);
        work.remove();
      }
    },
  };
}
