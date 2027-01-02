import { join } from "node:path";
import { explain, findProgram, instructions, jsonLines, output, transcript, workFolder } from "./cli.js";
import { ChatFailure } from "./local.js";
import { leadsAway, publicPage, webLink, type Link, type Part, type Seat } from "./seats.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NAME = "Claude";
const WEB = ["WebFetch", "WebSearch"];
/** Pages are fetched from this computer, so names that only resolve on a private network are refused. */
const PRIVATE = ["localhost", "*.localhost", "*.ts.net", "*.local", "*.lan", "*.internal", "*.home.arpa", "*.intranet", "*.corp"];
const SETTINGS = JSON.stringify({
  disableAllHooks: true,
  permissions: { deny: PRIVATE.map((name) => `WebFetch(domain:${name})`) },
});

/**
 * Claude, through the owner's own installed Claude Code and plan. It starts in an empty folder with no
 * settings, hooks, extensions or tools; with web search on, only search and page reading. If the program
 * reports any other tool, or a metered key, the question is not sent on.
 */
export function claudeSeat(home: string, model = "sonnet"): Seat {
  const root = join(home, "chat-work");
  let answers = "";
  async function plan(program: string, cwd: string) {
    const { code, text } = await output(program, ["auth", "status", "--json"], cwd);
    if (code !== 0) return false;
    const state = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as Json;
    return state.loggedIn === true && state.authMethod === "claude.ai" && (!state.apiKeySource || state.apiKeySource === "none");
  }
  return {
    id: "claude",
    name: NAME,
    by: "Anthropic",
    place: "cloud",
    web: true,
    pictures: true,
    async status() {
      const program = findProgram("claude");
      if (!program) return { ready: false, note: "Install Claude Code on this computer, then sign in." };
      const work = workFolder(root);
      try {
        return await plan(program, work.path)
          ? { ready: true, model: answers || model }
          : { ready: false, note: "Run claude in a terminal and sign in with your plan." };
      } catch {
        return { ready: false, note: "Run claude in a terminal and sign in with your plan." };
      } finally {
        work.remove();
      }
    },
    async *ask({ messages, web, signal }): AsyncGenerator<Part> {
      const program = findProgram("claude");
      if (!program) throw new ChatFailure("Claude Code is not installed on this computer.");
      const tools = web ? WEB : [];
      const work = workFolder(root);
      const stop = new AbortController();
      let opened = false;
      let wrote = false;
      const opening = new Map<string, Link>();
      let finished = false;
      try {
        if (!(await plan(program, work.path).catch(() => false)))
          throw new ChatFailure("Run claude in a terminal and sign in with your Claude plan.");
        signal.throwIfAborted();
        // Pictures go in front of the words, in order, each under its name.
        const images = messages.flatMap((m) => m.images ?? []);
        const content = [
          ...images.flatMap((i) => [
            { type: "text", text: `Picture: ${i.title}` },
            { type: "image", source: { type: "base64", media_type: i.type, data: i.data } },
          ]),
          { type: "text", text: transcript(messages) },
        ];
        const events = jsonLines(
          {
            name: NAME,
            program,
            signal: AbortSignal.any([signal, stop.signal]),
            input: images.length ? JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n" : transcript(messages),
            args: [
              "-p",
              ...(images.length ? ["--input-format", "stream-json"] : []),
              "--output-format", "stream-json",
              "--verbose",
              "--include-partial-messages",
              "--setting-sources", "",
              "--strict-mcp-config",
              "--disable-slash-commands",
              "--no-chrome",
              "--no-session-persistence",
              "--settings", SETTINGS,
              "--system-prompt", instructions(messages),
              "--model", model,
              "--tools", tools.join(","),
              ...(web ? ["--allowedTools", tools.join(",")] : []),
            ],
          },
          work.path,
        );
        for await (const e of events as AsyncIterable<Json>) {
          if (e.type === "system" && e.subtype === "init") {
            const given = Array.isArray(e.tools) ? [...(e.tools as string[])].sort() : undefined;
            if (!given || given.join() !== tools.join() || (Array.isArray(e.mcp_servers) && e.mcp_servers.length))
              throw new ChatFailure("Claude started with tools Chat did not ask for, so the question was stopped.");
            if (e.apiKeySource !== "none")
              throw new ChatFailure("Claude is set to a metered key. Sign in with your plan to use it in Chat.");
            if (typeof e.model === "string") answers = e.model;
            opened = true;
          } else if (e.type === "rate_limit_event" && e.rate_limit_info?.isUsingOverage === true) {
            throw new ChatFailure("Claude has reached its plan limit. Chat stopped when Claude reported paid extra usage.");
          } else if (!opened) continue;
          else if (e.type === "stream_event") {
            const d = e.event;
            if (d?.type === "content_block_delta" && d.delta?.type === "text_delta") {
              wrote = true;
              yield { text: String(d.delta.text) };
            }
            // Words written before a search and after it are separate paragraphs.
            else if (d?.type === "content_block_start" && d.content_block?.type === "text" && wrote) yield { text: "\n\n" };
            else if (d?.type === "content_block_start" && d.content_block?.type === "tool_use")
              yield { stage: d.content_block.name === "WebFetch" ? "Claude is reading a page" : "Claude is searching the web" };
          } else if (e.type === "assistant") {
            for (const part of e.message?.content ?? []) {
              if (part?.type !== "tool_use" || part.name !== "WebFetch") continue;
              const link = webLink(part.input?.url);
              // A second guard behind the settings above: an address that is not a public name ends the answer.
              if (link && !publicPage(link.url))
                throw new ChatFailure("Claude tried to open a private address, so the answer was stopped.");
              if (link) opening.set(String(part.id), link);
            }
          } else if (e.type === "user") {
            // A page counts as a source once it has opened.
            for (const part of Array.isArray(e.message?.content) ? (e.message.content as Json[]) : []) {
              const link = part.type === "tool_result" ? opening.get(String(part.tool_use_id)) : undefined;
              if (!link || part.is_error === true) continue;
              if (e.tool_use_result?.code === 200) yield { link };
              const to = webLink(/^\s*Redirect URL[^\n]*?:\s*(https?:\/\/\S+)/m.exec(String(e.tool_use_result?.result ?? ""))?.[1]);
              if (to && leadsAway(link.url, to.url)) yield { moved: link.url };
            }
          } else if (e.type === "result") {
            if (e.subtype !== "success" || e.is_error === true) throw new ChatFailure(explain(NAME, String(e.result ?? e.subtype)));
            finished = true;
          }
        }
        if (!finished) throw new ChatFailure("Claude did not finish. Try again.");
      } finally {
        stop.abort();
        work.remove();
      }
    },
  };
}
