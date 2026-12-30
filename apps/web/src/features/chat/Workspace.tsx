import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client.js";
import { CardLink, useCardPanel } from "../../components/CardPanel.js";
import type { WorkPackage } from "../../api/types.js";
import { STATUS_LABEL } from "../../lib/format.js";
import { useLastCard } from "../../lib/lastCard.js";
import { useMode } from "../../lib/mode.js";
import { usePopover } from "../../lib/popover.js";
import { packageMatchesScope, selectProject, useProjects, useActiveProject, WorkspaceProjectUser } from "../../lib/projects.js";
import { readString, writeString } from "../../lib/storage.js";
import { chat } from "./client.js";
import { resumeKey } from "./restoration.js";
import { nextWork, type NextWork } from "./nextWork.js";
import { liveFallback, useLiveStatus } from "../../lib/live.js";
import "./workspace.css";

// This is a private navigation shortcut, never a source or instruction for a model.
// Only IDs live on this device. Resolve them against the signed-in user's current data.
function useScope() {
  const user = useContext(WorkspaceProjectUser);
  const project = useActiveProject();
  const mode = useMode();
  const key = resumeKey(user, mode, project?.id);
  return { project, mode, key, user };
}

// A change of project while a thread stays on screen is not a visit in the new project.
export function useResumeKey(thread: string) {
  const { key } = useScope();
  const [visit, setVisit] = useState({ thread, key });
  if (visit.thread !== thread || (!thread && visit.key !== key)) setVisit({ thread, key });
  return visit.thread === thread && visit.key === key ? key : undefined;
}

function useTasks(enabled: boolean) {
  const { mode, project } = useScope();
  const list = useQuery({ queryKey: ["packages"], queryFn: api.packages, enabled, retry: false });
  const tasks = list.isSuccess ? list.data.filter(p => packageMatchesScope(p, mode, project)) : [];
  return { list, tasks };
}

function TaskState({ task }: { task: WorkPackage }) {
  const user = useContext(WorkspaceProjectUser);
  const inbox = useQuery({ queryKey: ["inbox", user ?? "", "badge"], queryFn: () => api.inbox(), enabled: false });
  const live = useLiveStatus();
  if (live.status === "unknown" || !inbox.isSuccess || inbox.dataUpdatedAt <= (live.droppedAt ?? 0)) return "Status unavailable";
  const waiting = inbox.isSuccess && inbox.data.items.find(i => i.package_id === task.id && i.package_revision === task.revision);
  if (waiting) return <span className="work-attention">{waiting.kind === "accept" ? "Needs approval" : "Needs you"}</span>;
  return STATUS_LABEL[task.status];
}

function WorkRow({ row, last }: { row: NextWork; last: boolean }) {
  const { task, state, agents, run, item } = row;
  const target = item?.href.to === "/packages/$id" ? item.href.hash : !item && run ? "run-" + run.id : "";
  return <CardLink id={task.id} className="work-row" {...(target ? { hash: target } : {})}>
    <small><b data-state={state}>{row.label}</b> · {task.id}{last && " · Last opened"}</small>
    <strong>{task.title}</strong>
    <span className="work-reason">{row.detail}</span>
    {!!agents.length && <small>{run ? "Agent" : "Assigned"} · {agents.join(", ")}</small>}
    <span className="work-action">{row.action} →</span>
  </CardLink>;
}

export function ContinueWork({ children, open, ready }: { ready: boolean; children: ReactNode; open: (id: string) => void }) {
  const { key, project, mode, user } = useScope();
  const projects = useProjects();
  const id = key && readString(key);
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
    inbox: inbox.isSuccess ? inbox.data : undefined, stale: status === "unknown" || !fresh(list.dataUpdatedAt) || !fresh(inbox.dataUpdatedAt),
    runs: runs.isSuccess && fresh(runs.dataUpdatedAt) && Array.isArray(runs.data) ? runs.data : undefined });
  if (!key) return children;
  const paired = thread && tasks.find(t => t.id === readString(key + ":" + thread.id));
  const picker = projects.length > 0 && <select className="work-project" aria-label="Workspace project"
    value={project?.id ?? ""} onChange={e => selectProject(user, e.target.value || null)}>
    <option value="">All projects in this mode</option>
    {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
  </select>;
  const problem = list.isError && <p role="status">Tasks unavailable. <button className="link" onClick={() => void list.refetch()}>Retry</button></p>;
  if (!thread && !rows.length) return <>{picker}{problem}{children}</>;
  const links = rows.map(row => <WorkRow key={row.task.id} row={row} last={last?.id === row.task.id} />);
  return <section className="work-resume" aria-label="Continue working">
    {picker}
    <h2>{rows[0]?.state === "needs-you" ? "Waiting on you" : "Pick up where you left off"}</h2>
    {problem}
    {links[0]}
    {thread && <button type="button" onClick={() => open(thread.id)}>
      <small>Continue chat{paired && " · " + paired.id}</small><strong>{thread.title ? "“" + thread.title + "”" : "Untitled chat"}</strong><span aria-hidden="true">→</span>
    </button>}
    {links.length > 1 && <details><summary>{links.length - 1} other {links.length === 2 ? "task" : "tasks"}
      {rows.slice(1).some(r => r.state === "needs-you") && " · Needs you"}
      {rows.slice(1).some(r => r.state === "blocked") && " · Blocked"}
      {rows.slice(1).some(r => r.state === "running") && " · Running"}</summary>{links.slice(1)}</details>}
    {ready ? <details><summary>Example questions</summary>{children}</details> : children}
  </section>;
}

export function TaskShortcut({ thread, resumeKey }: { thread: string; resumeKey: string | undefined }) {
  const { key } = useScope();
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
  const matches = tasks.filter(p => (p.id + " " + p.title + " " + (p.project ?? "")).toLowerCase().includes(filter.toLowerCase().trim()));
  function choose(next: string) {
    setId(next);
    writeString(storage, next);
    if (ref.current) ref.current.open = false;
    if (next) open(next);
  }
  return <div className="work-line">
    {selected && <CardLink className="work-current" id={selected.id} title={selected.title}>
      {selected.id} · <TaskState task={selected} /> · {selected.title}
    </CardLink>}
    <details className="chat-menu" ref={ref} onToggle={e => { expand(e.currentTarget.open); search(""); }}>
      <summary>{selected ? "Change task" : "Open task"} ▴</summary>
      {expanded && <div className="chat-popup">
        <h3>Open alongside this chat</h3>
        <p>This device remembers the shortcut. Task details stay out of the conversation.</p>
        <input type="search" aria-label="Find a task" placeholder="Find by title, project or ID" value={filter} onChange={e => search(e.target.value)} />
        {id && <button className="link" onClick={() => choose("")}>Remove shortcut</button>}
        {list.isPending ? <p role="status">Loading tasks…</p> : list.isError ?
          <p role="alert">Tasks unavailable. <button className="link" onClick={() => void list.refetch()}>Retry</button></p> :
          matches.length ? matches.map(p => <button key={p.id} className="chat-row" onClick={() => choose(p.id)}>
            <strong>{p.title}</strong><span>{p.id} · {STATUS_LABEL[p.status]}</span>
          </button>) : <p>{filter ? "No matching tasks." : "No tasks in this workspace."}</p>}
      </div>}
    </details>
  </div>;
}
