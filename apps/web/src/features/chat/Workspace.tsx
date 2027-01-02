import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client.js";
import { AttentionTarget } from "../../components/AttentionTarget.js";
import { CardLink, useCardPanel } from "../../components/CardPanel.js";
import { useDestinationMemory } from "./session.js";
import { changeNote, observation } from "./reviewState.js";
import { notificationKey } from "../../lib/attention.js";
import { STATUS_LABEL } from "../../lib/format.js";
import { useLastCard } from "../../lib/lastCard.js";
import { usePopover } from "../../lib/popover.js";
import { packageMatchesScope, selectProject, useProjects, WorkspaceProjectUser } from "../../lib/projects.js";
import { readString, writeString } from "../../lib/storage.js";
import { chat } from "./client.js";
import { placement, useThreadSpace } from "./threads.js";
import { nextWork, type NextWork } from "./nextWork.js";
import { liveFallback, useLiveStatus } from "../../lib/live.js";
import "./workspace.css";

// A change of project while a thread stays on screen is not a visit in the new project.
export function useResumeKey(thread: string) {
  const { resume: key } = useThreadSpace();
  const [visit, setVisit] = useState({ thread, key });
  if (visit.thread !== thread || (!thread && visit.key !== key)) setVisit({ thread, key });
  return visit.thread === thread && visit.key === key ? key : undefined;
}

function useTasks(enabled: boolean) {
  const { mode, project } = useThreadSpace();
  const list = useQuery({ queryKey: ["packages"], queryFn: api.packages, enabled, retry: false });
  const tasks = list.isSuccess ? list.data.filter(p => packageMatchesScope(p, mode, project)) : [];
  return { list, tasks };
}

// A view is not a sign-off. Remember the comparison point only for this signed-in session.
function useObservation(scope: string | undefined, row?: NextWork) {
  const opened = useDestinationMemory()?.memory.openedTasks;
  const key = scope && row && JSON.stringify([scope, row.task.id]);
  const current = row && observation(row);
  return {
    note: changeNote(key ? opened?.get(key) : undefined, current),
    record: () => { if (key && current) opened?.set(key, current); },
  };
}

export function OtherRequests({ row }: { row: NextWork }) {
  if (!row.additional || row.state === "stale") return null;
  const { mine, others } = row.additional;
  return <details className="work-requests">
    <summary>Also on {row.task.id} · {[
      mine.length ? mine.length + " more for you" : "",
      others.length ? others.length + " waiting on others" : "",
    ].filter(Boolean).join(" · ")}</summary>
    <ul>
      {mine.map(item => <li key={JSON.stringify([notificationKey(item), item.since, item.href])}>
        {item.detail}{" "}
        {item.href.to === "/packages/$id" && item.href.id === row.task.id &&
          <AttentionTarget item={item} className="link" />}
      </li>)}
      {others.map((reason, i) => <li key={"other-" + i}>{reason}</li>)}
    </ul>
  </details>;
}

function WorkRow({ row, last, scope }: { row: NextWork; last: boolean; scope: string }) {
  const { note, record } = useObservation(scope, row);
  const { task, state, agents, run, item } = row;
  const since = item && new Date(item.since);
  const content = <>
    <small><b data-state={state}>{row.label}</b> · {task.id}{state !== "stale" && " · Rev " + task.revision}{last && " · Last opened"}</small>
    {note && <strong className="work-change">{note} since you opened this task</strong>}
    <strong>{task.title}</strong>
    <span className="work-reason">{row.detail}</span>
    {since && Number.isFinite(since.getTime()) && <small>Waiting on you since <time dateTime={since.toISOString()}>{since.toLocaleString()}</time></small>}
    {!!agents.length && <small>{run ? "Agent" : "Assigned"} · {agents.join(", ")}</small>}
    <span className="work-action">{row.action} →</span>
  </>;
  return <>
    {item ? <AttentionTarget item={item} className="work-row" onOpen={record} label={content} />
      : <CardLink id={task.id} className="work-row" onOpen={record} {...(run ? { hash: "run-" + run.id } : {})}>{content}</CardLink>}
    <OtherRequests row={row} />
  </>;
}

// The example is local. Opening it only brings the evidence into view on short screens.
function SampleReview() {
  return <details className="work-sample">
    <summary>Explore a sample review</summary>
    <section aria-label="Sample review">
      <small>Sample · Read only · No assistant needed</small>
      <strong>Keep older catalog files readable</strong>
      <p>The client now reads both file formats. A reviewer found that the catalog changed after the tests ran.</p>
      <details onToggle={event => {
        if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "nearest" });
      }}>
        <summary>Inspect the evidence</summary>
        <p>The test used “fern”. The current file says “moss”. Ask for another check against the current file before approving.</p>
      </details>
    </section>
  </details>;
}

export function ContinueWork({ children, open, ready }: { ready: boolean; children: ReactNode; open: (id: string) => void }) {
  const user = useContext(WorkspaceProjectUser);
  const { resume: key, space, project, mode } = useThreadSpace();
  const projects = useProjects();
  const remembered = key && readString(key);
  const saved = space && remembered ? placement(space, remembered) : undefined;
  const id = saved && saved.scope !== space?.scope ? undefined : remembered;
  const history = useQuery({ queryKey: ["chat", "history"], queryFn: chat.history, enabled: !!id, retry: false });
  const thread = id && history.isSuccess ? history.data.threads.find(t => t.id === id) : undefined;
  const { list, tasks } = useTasks(!!user);
  const last = useLastCard(tasks);
  const inbox = useQuery({ queryKey: ["inbox", user ?? "", "badge"], queryFn: () => api.inbox(), enabled: !!user, retry: false });
  const runs = useQuery({ queryKey: ["active-runs"], queryFn: api.activeRuns, enabled: !!tasks.length,
    retry: false, refetchInterval: () => liveFallback(10000) });
  const { droppedAt, status } = useLiveStatus();
  const fresh = (at: number) => droppedAt === undefined || at > droppedAt;
  const rows = nextWork({ packages: tasks, mode, project, lastId: last?.id,
    inbox: inbox.isSuccess ? inbox.data : undefined, stale: status === "unknown" || list.isPaused || inbox.isPaused || !fresh(list.dataUpdatedAt) || !fresh(inbox.dataUpdatedAt),
    runs: runs.isSuccess && !runs.isPaused && fresh(runs.dataUpdatedAt) && Array.isArray(runs.data) ? runs.data : undefined });
  const empty = <>{children}{!ready && <SampleReview />}</>;
  if (!key) return empty;
  const paired = thread && tasks.find(t => t.id === readString(key + ":" + thread.id));
  const picker = projects.length > 0 && <select className="work-project" aria-label="Workspace project"
    value={project?.id ?? ""} onChange={e => selectProject(user, e.target.value || null)}>
    <option value="">All projects in this mode</option>
    {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
  </select>;
  const problem = list.isError && <p role="status">Tasks unavailable. <button className="link" onClick={() => void list.refetch()}>Retry</button></p>;
  if (!thread && !rows.length) return <>{picker}{problem}{empty}</>;
  const links = rows.map(row => <WorkRow key={row.task.id} scope={key} row={row} last={last?.id === row.task.id} />);
  return <section className="work-resume" aria-label="Continue working">
    {picker}
    <h2>{rows[0]?.state === "needs-you" ? "Waiting on you" : "Pick up where you left off"}</h2>
    {problem}
    {links[0]}
    {thread && <button type="button" onClick={() => open(thread.id)}>
      <small>Continue chat{paired && " · " + paired.id}</small><strong>{thread.title ? "“" + thread.title + "”" : "Untitled chat"}</strong><span aria-hidden="true">→</span>
    </button>}
    {links.length > 1 && <details><summary>{links.length - 1} other {links.length === 2 ? "task" : "tasks"} {project ? "in this project" : "in this mode"}
      {rows.slice(1).some(r => r.state === "needs-you") && " · Needs you"}
      {rows.slice(1).some(r => r.state === "blocked") && " · Blocked"}
      {rows.slice(1).some(r => r.state === "running") && " · Running"}</summary>{links.slice(1)}</details>}
    {ready ? <details><summary>Example questions</summary>{children}</details> : children}
  </section>;
}

export function TaskShortcut({ thread, resumeKey }: { thread: string; resumeKey: string | undefined }) {
  const { resume: key } = useThreadSpace();
  const open = useCardPanel();
  useEffect(() => { if (resumeKey) writeString(resumeKey, thread); }, [resumeKey, thread]);
  if (!key || !open) return null;
  const storage = key + ":" + thread;
  return <TaskPicker key={storage} storage={storage} open={id => open({ id })} />;
}

function TaskPicker({ storage, open }: { storage: string; open: (id: string) => void }) {
  const [id, setId] = useState(() => readString(storage) ?? "");
  const [expanded, expand] = useState(false);
  const [filter, search] = useState("");
  const ref = useRef<HTMLDetailsElement>(null);
  usePopover(ref);
  const { list, tasks } = useTasks(expanded || !!id);
  const selected = tasks.find(p => p.id === id);
  const user = useContext(WorkspaceProjectUser);
  const { resume: key, mode, project } = useThreadSpace();
  const inbox = useQuery({ queryKey: ["inbox", user ?? "", "badge"], queryFn: () => api.inbox(), enabled: false });
  const { status, droppedAt } = useLiveStatus();
  const observedAt = Math.min(list.dataUpdatedAt, inbox.dataUpdatedAt);
  const stale = status === "unknown" || list.isPaused || inbox.isPaused || !inbox.isSuccess || observedAt <= (droppedAt ?? 0);
  const row = selected && nextWork({ packages: [selected], mode, project, inbox: inbox.data, stale })[0];
  const { note, record } = useObservation(key, row);
  const label = stale ? "Status unavailable" : row?.label ?? (selected && STATUS_LABEL[selected.status]);
  const matches = tasks.filter(p => (p.id + " " + p.title + " " + (p.project ?? "")).toLowerCase().includes(filter.toLowerCase().trim()));
  const memory = useDestinationMemory()?.memory;
  function choose(next: string) {
    setId(next);
    writeString(storage, next);
    if (ref.current) ref.current.open = false;
    if (next) {
      const task = tasks.find(t => t.id === next);
      if (task && key && !stale) {
        const current = nextWork({ packages: [task], mode, project, inbox: inbox.data })[0];
        const seen = current && observation(current);
        if (seen) memory?.openedTasks.set(JSON.stringify([key, next]), seen);
      }
      open(next);
    }
  }
  return <div className="work-line">
    {selected && <CardLink className="work-current" id={selected.id} title={selected.title} onOpen={record}>
      {note && <strong className="work-change">{note}</strong>}
      {selected.id} · <span className={row?.state === "needs-you" ? "work-attention" : undefined}>{label}</span>
      {!stale && <> · Rev {selected.revision}</>} · {selected.title}
    </CardLink>}
    <details className="chat-menu" ref={ref} onToggle={e => { expand(e.currentTarget.open); search(""); }}>
      <summary>{selected ? "Change task" : "Open task"} ▴</summary>
      {expanded && <div className="chat-popup">
        {selected && !filter && <section className="work-observation" aria-label="Task status">
          <strong>{selected.title}</strong>
          <div>{selected.id} · {row?.state === "needs-you" && "Waiting on you · "}{label}{!stale && " · Rev " + selected.revision}</div>
          {note && <strong className="work-change">{note} since you opened this task</strong>}
          {!stale && <>
            {row && <div>{row.detail}</div>}
            <small>Checked <time dateTime={new Date(observedAt).toISOString()}>{new Date(observedAt).toLocaleString()}</time></small>
          </>}
        </section>}
        <h3>Open alongside this chat</h3>
        <p>This device remembers the shortcut. Task details stay out of the conversation.</p>
        <input type="search" aria-label="Find a task" placeholder="Find by title, project or ID" value={filter} onChange={e => search(e.target.value)} />
        {id && <button className="link" onClick={() => choose("")}>Remove shortcut</button>}
        {list.isPending ? <p role="status">Loading tasks…</p> : list.isError ?
          <p role="alert">Tasks unavailable. <button className="link" onClick={() => void list.refetch()}>Retry</button></p> :
          matches.length ? matches.map(p => <button key={p.id} className="chat-row" onClick={() => choose(p.id)}>
            <strong>{p.title}</strong><span>{p.id} · {stale ? "Status unavailable" : "Phase · " + STATUS_LABEL[p.status]}</span>
          </button>) : <p>{filter ? "No matching tasks." : "No tasks in this workspace."}</p>}
      </div>}
    </details>
  </div>;
}
