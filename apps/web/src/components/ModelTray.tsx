import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { CHECKOUT_AUTHORS, CLI_ECOSYSTEMS, formatModelLabel, modelsForEcosystem, runnableHere,
  type CliEcosystemId } from "../lib/runtimes.js";
import { useAgentPlatform, useRuntimeHolds } from "../lib/useAgents.js";
import { AgentMark } from "./AgentMark.js";
import "./ModelTray.css";

const MIME = "application/x-control-rod-runtime";
type Pick = { ecosystem: CliEcosystemId; model: string };
type Role = "author" | "checker";

export function ModelTray({ live, checkout, assign, children }: {
  live: Partial<Record<CliEcosystemId, string[]>>;
  checkout: boolean;
  assign: (role: Role, pick: Pick) => void;
  children: (role: Role) => ReactNode;
}) {
  const platform = useAgentPlatform();
  const hold = useRuntimeHolds();
  const [selected, select] = useState("");
  const dragging = useRef("");
  // A drop ends custom-ID editing for that role only, even if the chosen ID did not change.
  const [revision, reset] = useState({ author: 0, checker: 0 });
  const [status, say] = useState("");
  const groups = CLI_ECOSYSTEMS.filter(eco => runnableHere(eco, platform)).map(eco => ({
    eco, models: modelsForEcosystem(eco.id, live[eco.id]).map(model => ({
      key: eco.id + "/" + model, model, ecosystem: eco.id, name: eco.label,
    })),
  }));
  const pick = groups.flatMap(g => g.models).find(m => m.key === selected);

  function target(role: Role, label: string) {
    const blocked = role === "author" && checkout && pick && !CHECKOUT_AUTHORS.includes(pick.ecosystem);
    function apply() {
      if (!pick || blocked) return;
      assign(role, { ecosystem: pick.ecosystem, model: pick.model });
      reset(current => ({ ...current, [role]: current[role] + 1 }));
      say(pick.name + " · " + formatModelLabel(pick.model) + " assigned to " + role + ".");
      select("");
    }
    function accepts(e: DragEvent) {
      return !!pick && !blocked && dragging.current === pick.key && e.dataTransfer.types.includes(MIME);
    }
    return <div className="runtime-target" data-active={!!pick && !blocked}
      onDragOver={e => { if (accepts(e)) e.preventDefault(); }}
      onDrop={e => {
        e.preventDefault();
        if (accepts(e) && e.dataTransfer.getData(MIME) === dragging.current) apply();
        dragging.current = "";
      }}>
      {pick && <button type="button" className="btn small" disabled={!!blocked} onClick={apply}>
        {blocked ? "Cannot author in a checkout" : "Assign to " + label}
      </button>}
      <div key={revision[role]}>{children(role)}</div>
    </div>;
  }
  return <>
    <div className="runtime-source">
      <select aria-label="Model to assign" value={pick?.key ?? ""} onChange={e => { select(e.target.value); say(""); }}>
        <option value="">Choose a model to assign…</option>
        {groups.map(({ eco, models }) => <optgroup key={eco.id} label={eco.label + hold(eco.id).note}>
          {models.map(m => <option key={m.key} value={m.key}>{eco.label} · {formatModelLabel(m.model)}</option>)}
        </optgroup>)}
      </select>
      {pick && <span className="runtime-grip" draggable
        onDragStart={e => {
          dragging.current = pick.key;
          e.dataTransfer.setData(MIME, pick.key);
          e.dataTransfer.effectAllowed = "copy";
        }} onDragEnd={() => { dragging.current = ""; }}>
        <AgentMark id={pick.ecosystem} name={pick.name} size={24} /> Drag to a role
      </span>}
    </div>
    {status && <p className="small muted" role="status">{status}</p>}
    <div className="cr-runtime-grid">{target("author", "author")}{target("checker", "checker")}</div>
  </>;
}
