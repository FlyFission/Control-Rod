import { useMemo, useState } from "react";
import { CardLink } from "../components/CardPanel.js";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { OfficeItem, WorkPackage } from "../api/types.js";
import { plainItem } from "../lib/plainError.js";
import { RecentCaptures } from "../components/Captures.js";
import { projectDisplayName, useProjects } from "../lib/projects.js";
import { readSession, writeSession } from "../lib/storage.js";
import { useOpenNewWork } from "../lib/newWork.js";
import { MODE_COPY, useMode, type EngineeringMode } from "../lib/mode.js";

const FILTER_KEY = "cr.packages.filter";
const STATUS_KEY = "cr.packages.status";

/**
 * The board's words for where a card stands, in the workspace's engineering mode, so a card reads the
 * same here as on the board. The list carries no pre-check outcome, so a card in verification may be
 * with the checker or waiting on the person: it reads a neutral "In review" rather than the column word.
 */
export function cardStatusWords(mode: EngineeringMode): Record<WorkPackage["status"], string> {
  const cols = MODE_COPY[mode].boardColumns;
  return {
    draft: cols.ready,
    released: cols.drafting,
    "in-work": cols.drafting,
    "in-verification": "In review",
    accepted: cols.reached,
    closed: "Closed",
  };
}

/**
 * A card's words in this list. A card whose latest run failed or was stopped (the office's "unfinished"
 * item, as the Inbox and Today read it) says so with the reason, never the column word alone (#392).
 */
export function cardLabel(p: WorkPackage, office: readonly OfficeItem[], words: Record<WorkPackage["status"], string>): string {
  const ended = office.find((o) => o.kind === "unfinished" && o.package_id === p.id && o.package_revision === p.revision);
  if (!ended) return words[p.status];
  const said = plainItem({ ...ended, risk: { label: "" } });
  return said.detail ? `${said.label}: ${said.detail}` : said.label;
}

/**
 * All cards (specification 12): every card in every project, to find one and open it. New work
 * starts from New card, the one place a task is typed. Filters are remembered for the session.
 */
export function Packages() {
  const openNewWork = useOpenNewWork();
  return (
    <div className="place packages-place">
      <header className="place-head packages-head">
        <div>
          <h1>All cards</h1>
          <p className="muted">Every card in every project. Open one to see where it stands.</p>
        </div>
        {openNewWork !== undefined && (
          <button type="button" className="btn" onClick={() => openNewWork()}>
            + New card
          </button>
        )}
      </header>
      <PackageList />
      <RecentCaptures />
    </div>
  );
}

function PackageList() {
  const q = useQuery({ queryKey: ["packages"], queryFn: api.packages });
  const office = useQuery({ queryKey: ["office"], queryFn: api.office });
  const [text, setText] = useState(() => readSession(FILTER_KEY));
  const [status, setStatus] = useState(() => readSession(STATUS_KEY, "all"));
  const all = q.data ?? [];
  const shown = useMemo(() => filterPackages(all, text, status), [all, text, status]);
  const projects = useProjects();
  const mode = useMode();
  const CARD_STATUS = useMemo(() => cardStatusWords(mode), [mode]);
  return (
    <section className="panel packages-list" aria-labelledby="pkg-list-title">
      <div className="panel-head">
        <h2 id="pkg-list-title" className="sr-only">
          Cards
        </h2>
        <span className="muted small">{shown.length === all.length ? `${all.length} ${all.length === 1 ? "card" : "cards"}` : `${shown.length} of ${all.length} cards`}</span>
      </div>
      <div className="filters">
        <label className="field">
          <span>Find</span>
          <input
            type="search"
            value={text}
            placeholder="Search by title or project"
            onChange={(e) => {
              setText(e.target.value);
              writeSession(FILTER_KEY, e.target.value);
            }}
          />
        </label>
        <label className="field">
          <span>Show</span>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              writeSession(STATUS_KEY, e.target.value);
            }}
          >
            <option value="all">All cards</option>
            <option value="open">Still open</option>
            {Object.entries(CARD_STATUS).filter(([k]) => k !== "released").map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {q.isLoading && <p className="muted">Loading</p>}
      {q.isError && (
          <div role="alert" className="error">
            <p>{q.data === undefined ? "The cards could not be loaded." : "The cards could not be refreshed; this list may be out of date."}</p>
            <button type="button" className="btn small" onClick={() => void q.refetch()}>
              Try again
            </button>
          </div>
        )}
        {q.isSuccess && all.length === 0 && <p className="muted">No cards yet. Press New card to make the first one.</p>}
      {all.length > 0 && shown.length === 0 && (
        <p className="muted">
          No card matches.{" "}
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setText("");
              setStatus("all");
              writeSession(FILTER_KEY, "");
              writeSession(STATUS_KEY, "all");
            }}
          >
            Show all cards
          </button>
        </p>
      )}
      <ul className="package-list">
        {shown.map((p) => (
          <li key={p.id}>
            <CardLink id={p.id} className="package-row">
              <span className="package-row-title">{p.title}</span>
              <span className="small muted">
                {cardLabel(p, office.data ?? [], CARD_STATUS)} · {projectDisplayName(p.project, projects)}
              </span>
            </CardLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Cards matching the text (every word, anywhere in title, id, project or discipline) and the status choice. */
const hay = (p: WorkPackage) => `${p.title} ${p.id} ${p.project} ${p.discipline ?? ""}`.toLowerCase();

export function filterPackages(all: WorkPackage[], text: string, status: string): WorkPackage[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((p) => {
    if (status === "open" && (p.status === "accepted" || p.status === "closed")) return false;
    if (status === "in-work" && (p.status === "in-work" || p.status === "released")) return words.every((w) => hay(p).includes(w));
    if (status !== "open" && status !== "all" && p.status !== status) return false;
    return words.every((w) => hay(p).includes(w));
  });
}
