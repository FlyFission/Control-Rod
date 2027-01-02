import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useLayoutEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import { ApiError } from "../../api/client.js";
import { chat, type Turn } from "./client.js";
import { families, isOrigin, placement, useThreadSpace, type Origin } from "./threads.js";
import "./threads.css";

type Summary = { id: string; title: string };

export function ProjectThreads({ rail, threads, query, live, render }: {
  rail: boolean; threads: Summary[]; query: string; live: string | undefined;
  render: (item: Summary, detail?: ReactNode, depth?: number) => ReactNode;
}) {
  const { name, space } = useThreadSpace();
  const { rows, other } = useMemo(() => space ? families(space, threads) : { rows: [], other: threads }, [space, threads]);
  const Heading = rail ? "h2" : "h3";
  const search = query.trim().toLowerCase();
  const matches = (t: Summary) => t.title.toLowerCase().includes(search);
  const visible = rows.filter(matches);
  const unassigned = other.filter(matches);
  if (!visible.length && !unassigned.length) return <p>{search ? "No matching recent chats here." : "No recent chats to show here."}</p>;
  return <>
    {visible.length > 0 && <section className="thread-list" aria-label="Project threads">
      <Heading className="thread-heading">{name} · Threads <span>{visible.length}</span></Heading>
      {visible.map(t => render(t, <small>
        {live === t.id && <b>Answering · </b>}
        {t.missing ? "Side chat · Origin not listed" : t.depth ? "Side chat" : "Main chat"}
        {t.count > 0 && " · " + t.count + (t.count === 1 ? " branch" : " branches")}
      </small>, search ? 0 : t.depth))}
    </section>}
    {unassigned.length > 0 && <section className="thread-list" aria-label="Unassigned chats">
      {space && <Heading className="thread-heading">Unassigned chats</Heading>}
      {unassigned.map(t => render(t, live === t.id ? <small><b>Answering</b></small> : undefined))}
    </section>}
  </>;
}

export function OriginLink({ origin, open }: { origin: Origin; open: (id: string) => void }) {
  const { space } = useThreadSpace();
  const navigate = useNavigate();
  const parent = space && placement(space, origin.thread);
  const inScope = space && (!parent || parent.scope === space.scope);
  const list = useQuery({ queryKey: ["chat", "history"], queryFn: chat.history, enabled: !!inScope, retry: false });
  const denied = list.error instanceof ApiError && [401, 403].includes(list.error.status);
  // Keep a confirmed button mounted during refresh. Never promote cached
  // data from a different scope or an errored query while retrying.
  const [confirmed, setConfirmed] = useState<string>();
  const key = inScope ? JSON.stringify([space.user, space.scope, origin.thread]) : undefined;
  const source = key && list.isSuccess && (!list.isFetching || confirmed === key) &&
    list.data.threads.find(t => t.id === origin.thread);
  useLayoutEffect(() => { setConfirmed(source ? key : undefined); }, [source, key]);
  return <nav className="thread-origin" aria-label="Side chat">
    {source && space ? <>
      <button className="link" type="button" onClick={() => open(source.id)}>← {source.title || "Original chat"}</button>
      <button className="link" type="button" onClick={() => void navigate({
        to: "/chat/$threadId", params: { threadId: source.id }, state: { showRequest: { ...space, ...origin } },
      })}>Show request</button>
    </> : !inScope || denied ? <span role="status">Original chat unavailable here.</span>
      : list.isError ? <>
        <span role="status">Couldn’t load recent chats.</span>
        <button type="button" className="link" disabled={list.isFetching} onClick={() => void list.refetch()}>Retry</button>
      </> : <span role="status">{list.isPending || list.isFetching ? "Finding original chat…" : "Original chat not listed here. History shows up to 100 recent chats."}</span>}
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
  const visit = useRouterState({ select: s => s.location.state });
  const request = visit.showRequest;
  useLayoutEffect(() => {
    if (!space || !isOrigin(request) || request.user !== space.user ||
        request.scope !== space.scope || request.thread !== thread || !ready) return;
    // Consume only this visit's focus request. Keep the router key, index,
    // scroll restoration state and any unrelated navigation state intact.
    const state = window.history.state;
    const current = state?.showRequest;
    if (state?.__TSR_key !== visit.__TSR_key || current?.thread !== thread || current.turn !== request.turn ||
        current.scope !== space.scope || current.user !== space.user) return;
    const index = displayed.findIndex(t => t.turnId === request.turn);
    if (index < 0 && !preview && turns.some(t => t.turnId === request.turn)) {
      setLeaf(request.turn);
      return;
    }
    const next = { ...state };
    delete next.showRequest;
    window.history.replaceState(next, "");
    const article = feed.current?.querySelectorAll<HTMLElement>(".chat-turn")[index];
    if (!article) {
      setNotice("Original request unavailable in this view.");
      return;
    }
    setJump(true);
    article.focus({ preventScroll: true });
    article.scrollIntoView({ block: "start" });
  }, [visit, request, thread, space, ready, displayed, preview, turns, feed, setLeaf, setNotice, setJump]);
}
