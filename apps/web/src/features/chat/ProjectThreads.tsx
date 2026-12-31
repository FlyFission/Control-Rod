import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { chat, type Turn } from "./client.js";
import { families, isOrigin, placement, useThreadSpace, type Origin } from "./threads.js";
import "./threads.css";

type Summary = { id: string; title: string };

export function ProjectThreads({ threads, query, live, render }: {
  threads: Summary[]; query: string; live: string | undefined;
  render: (item: Summary, detail?: ReactNode, depth?: number) => ReactNode;
}) {
  const { name, space } = useThreadSpace();
  const { rows, other } = useMemo(() => space ? families(space, threads) : { rows: [], other: threads }, [space, threads]);
  const matches = (t: Summary) => t.title.toLowerCase().includes(query.trim().toLowerCase());
  const visible = rows.filter(matches);
  const unassigned = other.filter(matches);
  if (!visible.length && !unassigned.length) return <p>{query ? "No titles match." : "Your first question starts a conversation."}</p>;
  return <>
    {visible.length > 0 && <section className="thread-list" aria-label="Project threads">
      <h3>{name} · Threads <span>{visible.length}</span></h3>
      {visible.map(t => render(t, <small>
        {live === t.id && <b>Answering · </b>}
        {t.missing ? "Origin unavailable" : t.depth ? "Side chat" : "Main chat"}
        {t.count > 0 && " · " + t.count + (t.count === 1 ? " branch" : " branches")}
      </small>, t.depth))}
    </section>}
    {unassigned.length > 0 && <section className="thread-list" aria-label="Unassigned chats">
      {space && <h3>Unassigned chats</h3>}
      {unassigned.map(t => render(t))}
    </section>}
  </>;
}

export function OriginLink({ origin, open }: { origin: Origin; open: (id: string) => void }) {
  const { space } = useThreadSpace();
  const navigate = useNavigate();
  const list = useQuery({ queryKey: ["chat", "history"], queryFn: chat.history, retry: false });
  const parent = space && placement(space, origin.thread);
  const source = space && (!parent || parent.scope === space.scope) && list.isSuccess &&
    list.data.threads.find(t => t.id === origin.thread);
  return <nav className="thread-origin" aria-label="Side chat">
    {source && space ? <>
      <button className="link" type="button" onClick={() => open(source.id)}>← {source.title || "Original chat"}</button>
      <button className="link" type="button" onClick={() => void navigate({
        to: "/chat/$threadId", params: { threadId: source.id }, state: { showRequest: { ...space, ...origin } },
      })}>Show request</button>
    </> : <span role="status">{list.isPending ? "Finding original chat…" : "Original chat unavailable"}</span>}
  </nav>;
}

// An ordinary return restores the reader's position. Only Show request moves
// focus, once a fresh snapshot confirms the requested turn is still available.
export function useRequestFocus({ thread, feed, displayed, turns, preview, ready, setLeaf, setNotice, setJump }: {
  thread: string; feed: RefObject<HTMLDivElement | null>; displayed: Turn[]; turns: Turn[];
  preview: boolean; ready: boolean;
  setLeaf: (turn: string) => void; setNotice: (text: string) => void; setJump: (held: boolean) => void;
}) {
  const { space } = useThreadSpace();
  const request = useRouterState({ select: s => s.location.state.showRequest });
  const located = useRef(false);
  useLayoutEffect(() => {
    if (located.current || !space || !isOrigin(request) || request.user !== space.user ||
        request.scope !== space.scope || request.thread !== thread || !ready) return;
    const index = displayed.findIndex(t => t.turnId === request.turn);
    if (index < 0 && !preview && turns.some(t => t.turnId === request.turn)) {
      setLeaf(request.turn);
      return;
    }
    located.current = true;
    const article = feed.current?.querySelectorAll<HTMLElement>(".chat-turn")[index];
    if (!article) {
      setNotice("Original request unavailable in this view.");
      return;
    }
    setJump(true);
    article.focus({ preventScroll: true });
    article.scrollIntoView({ block: "start" });
  }, [request, thread, space, ready, displayed, preview, turns, feed, setLeaf, setNotice, setJump]);
}
