import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { explain, findProgram, instructions, jsonLines, output, transcript, workFolder } from "./cli.js";
import { ChatFailure } from "./local.js";
import { Reached, type Part, type Seat } from "./seats.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NAME = "Gemini";
const AGENT = "control-rod-chat";
/** Antigravity quietly drops what comes after about 190,000 characters, and the question comes last.
 * Attached text stays well below that, with space left for the conversation and a second round. */
const ROOM = 120_000;
const MOST = 180_000;

/**
 * Gemini, through the owner's own installed Antigravity and plan. The program has no way to start
 * without its tools listed, so Chat gives it an agent that holds none (or web search alone), checks
 * that this agent is the one that started, and ends the answer at the first step of any other kind.
 */
export function geminiSeat(home: string, model = "gemini-4-neon-medium"): Seat {
  const root = join(home, "chat-work");
  return {
    id: "gemini",
    name: NAME,
    by: "Google",
    place: "cloud",
    web: true,
    searchOnly: true,
    room: ROOM,
    async status() {
      if (!/^gemini-[a-z0-9.-]+$/.test(model)) return { ready: false, note: "Choose a Gemini model in Chat settings." };
      const program = findProgram("agy");
      if (!program) return { ready: false, note: "Install Antigravity on this computer, then sign in." };
      const work = workFolder(root);
      try {
        const { code } = await output(program, ["models"], work.path, 20_000);
        return code === 0 ? { ready: true, model } : { ready: false, note: "Run agy in a terminal and sign in with your plan." };
      } finally {
        work.remove();
      }
    },
    async *ask({ messages, web, signal }): AsyncGenerator<Part> {
      const program = findProgram("agy");
      if (!program) throw new ChatFailure("Antigravity is not installed on this computer.");
      if (!/^gemini-[a-z0-9.-]+$/.test(model)) throw new ChatFailure("Choose a Gemini model in Chat settings.");
      const said = transcript(messages);
      if (Buffer.byteLength(said) > MOST) throw new ChatFailure("This is more than Gemini can read at once. Ask another assistant or attach less.");
      const work = workFolder(root);
      const stop = new AbortController();
      let opened = false;
      let wrote = false;
      let step: unknown;
      try {
        const folder = join(work.path, ".agents", "agents", AGENT);
        mkdirSync(folder, { recursive: true });
        writeFileSync(
          join(folder, "agent.md"),
          [
            "---",
            `name: ${AGENT}`,
            "description: Answers questions in Chat.",
            "excludeDefaultComponents: true",
            `tools: ${web ? '["search_web"]' : "[]"}`,
            "mainAgent: true",
            "subagent: false",
            "inheritMcp: false",
            "---",
            "",
            instructions(messages),
          ].join("\n"),
        );
        const events = jsonLines(
          {
            name: NAME,
            program,
            signal: AbortSignal.any([signal, stop.signal]),
            talk: (send) => send({ event: "user", message: { content: said } }),
            args: [
              "--input-format", "stream-json",
              "--output-format", "stream-json",
              "--sandbox",
              "--disable-slash-commands",
              "--agent", AGENT,
              "--model", model,
            ],
          },
          work.path,
        );
        for await (const e of events as AsyncIterable<Json>) {
          if (e.event === "init") {
            if (e.init?.agent !== AGENT || !String(e.init?.model).startsWith("gemini-"))
              throw new ChatFailure("Antigravity started differently than Chat asked, so the question was stopped.");
            opened = true;
          } else if (e.event === "step_update") {
            const s = (e.step_update ?? {}) as Json;
            const tool = s.tool_name ?? s.tool_info?.name;
            if (tool || s.step_type === "tool") {
              if (!web || tool !== "search_web")
                throw new Reached("Gemini tried to use a tool Chat does not allow, so the answer was stopped.");
              if (s.state === "ACTIVE" || s.state === "DONE") yield { stage: "Gemini is searching the web" };
            } else if (s.step_type === "agent_response" && s.text_delta) {
              if (!opened) throw new ChatFailure("Antigravity started differently than Chat asked, so the question was stopped.");
              if (wrote && step !== s.step_index) yield { text: "\n\n" };
              step = s.step_index;
              wrote = true;
              yield { text: String(s.text_delta) };
            }
          } else if (e.event === "result") {
            if (e.result?.status !== "SUCCESS")
              throw new ChatFailure(explain(NAME, JSON.stringify(e.result?.error ?? e.result?.finished_reason ?? "")));
            if (!opened) throw new ChatFailure("Antigravity did not confirm the Chat agent.");
            if (!wrote && e.result.response) yield { text: String(e.result.response) };
            return;
          }
        }
        signal.throwIfAborted();
        throw new ChatFailure("Gemini did not finish. Try again.");
      } finally {
        stop.abort();
        work.remove();
      }
    },
  };
}
