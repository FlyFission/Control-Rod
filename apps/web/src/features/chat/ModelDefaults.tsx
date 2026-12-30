import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AgentMark } from "../../components/AgentMark.js";
import { chosen, modelName, MODES, type Choice, type Mode, type Seat } from "./seats.js";
import "./model-defaults.css";

const MIME = "application/x-control-rod-seat";

export function ModelDefaults({ seats, saved, save, close }: {
  seats: Seat[];
  saved: Choice;
  save: (next: Choice) => void;
  close: () => void;
}) {
  // Keep explicit rosters, including offline entries. A one-turn fallback must never become the default.
  const [changes, setChanges] = useState<Partial<Pick<Choice, Mode>>>({});
  const draft = { ...saved, ...changes };
  const [pick, select] = useState("");
  const drag = useRef("");
  const [message, say] = useState("");
  const find = (id: string) => seats.find(s => s.id === id);
  const roster = (mode: Mode) => {
    const ids = draft[mode];
    if (ids === undefined) return chosen(mode, draft, seats).map(s => s.id);
    return typeof ids === "string" ? [ids] : ids;
  };
  function assign(mode: Mode, id: string) {
    const seat = find(id);
    if (!seat?.ready) return say("Choose an available model first.");
    if (mode === "deep" && !seat.web) return say("Deep research needs a model with web access.");
    const others = roster(mode).filter(x => x !== id);
    if (mode !== "chat" && others.length >= 4) return say("Remove a member first. Up to four can take part.");
    setChanges({ ...changes, [mode]: mode === "chat" ? id : [id, ...others] });
    say(seat.name + " selected for " + MODES[mode].name + ".");
    select("");
  }
  const short = draft.council !== saved.council && roster("council").length < 2;
  const empty = draft.deep !== saved.deep && !roster("deep").length;
  return <div className="model-defaults">
    <p>Drag a model onto a role, or select it and tap the role. The first available member leads.</p>
    <div className="model-list">
      {seats.map(s => <button type="button" key={s.id} disabled={!s.ready} draggable={s.ready}
        aria-pressed={pick === s.id} onClick={() => { select(pick === s.id ? "" : s.id); say(""); }}
        onDragStart={e => {
          drag.current = s.id;
          e.dataTransfer.setData(MIME, s.id);
          e.dataTransfer.effectAllowed = "copy";
          select(s.id);
        }} onDragEnd={() => { drag.current = ""; select(""); }}>
        <AgentMark id={s.id} name={s.name} size={30} />
        <span><strong>{s.name}</strong><small>{s.model ? modelName(s.model) : "Provider default"} · {s.by}</small></span>
        <small>{!s.ready ? "Offline" : s.place === "local" ? "Local" : s.web ? "Web" : "Cloud"}</small>
      </button>)}
    </div>
    {(Object.keys(MODES) as Mode[]).map(mode => {
      const ids = roster(mode);
      return <section key={mode} className="model-role" data-picking={!!pick}
        onDragOver={e => { if (drag.current && e.dataTransfer.types.includes(MIME)) e.preventDefault(); }}
        onDrop={e => {
          e.preventDefault();
          if (drag.current && e.dataTransfer.getData(MIME) === drag.current) assign(mode, drag.current);
          drag.current = "";
        }}>
        <button type="button" className="model-assign" onClick={() => assign(mode, pick)}
          aria-label={"Assign to " + MODES[mode].name}>
          <strong>{MODES[mode].name}</strong>
          <span>{pick ? (mode === "chat" ? "Use " : "Lead with ") + find(pick)?.name :
            mode === "chat" ? "Default" : mode === "deep" ? "Web only" : "2 to 4 members"}</span>
        </button>
        <div className="model-members">
          {ids.map((id, i) => {
            const seat = find(id);
            const name = seat?.name ?? "Saved model " + (i + 1);
            return <span key={id}>
              {mode !== "chat" && chosen(mode, draft, seats)[0]?.id === id && <small>Lead</small>}
              {name}{(!seat?.ready || (mode === "deep" && !seat.web)) && " · unavailable"}
              {mode !== "chat" && <button type="button" aria-label={"Remove " + name + " from " + MODES[mode].name}
                onClick={() => { setChanges({ ...changes, [mode]: ids.filter(x => x !== id) }); say(""); }}>×</button>}
            </span>;
          })}
          {!ids.length && <small>Choose a model above</small>}
        </div>
      </section>;
    })}
    <div role="status">{short ? "Choose at least two Council members." : empty ? "Choose a researcher." : message}</div>
    <div className="model-actions">
      <Link to="/workflow">Workflow roles →</Link>
      <button className="btn" onClick={close}>Cancel</button>
      <button className="btn primary" disabled={!Object.keys(changes).length || short || empty} onClick={() => save(draft)}>Save defaults</button>
    </div>
    <small>Saved on this device. You can change the selection beside Send.</small>
  </div>;
}
