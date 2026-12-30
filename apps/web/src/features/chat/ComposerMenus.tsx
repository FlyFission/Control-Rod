import { useRef, type ReactNode, type RefObject } from "react";
import { usePopover } from "../../lib/popover.js";
import type { About, Draft } from "./session.js";
import { LookInto } from "./Work.js";
import { chosen, modelName, MODES, names, type Choice, type Mode, type Seat } from "./seats.js";

type Popup = RefObject<HTMLDetailsElement | null>;
function Menu({ trigger, name, label, children }: { trigger: Popup; name: string; label: string; children: ReactNode }) {
  usePopover(trigger);
  return <details ref={trigger} className="chat-menu" onKeyDown={e => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.open = true;
    const items = [...el.querySelectorAll<HTMLElement>("button:enabled, input:enabled")];
    if (!items.length) return;
    const i = items.findIndex(item => item === document.activeElement);
    if (e.key === "End" || (i < 0 && e.key === "ArrowUp")) items.at(-1)?.focus();
    else if (e.key === "Home") items[0]?.focus();
    else items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  }}>
    <summary role="button" aria-label={name + " · " + label} title={label}>
      <span>{label}</span><span aria-hidden="true">▾</span>
    </summary>
    <div className="chat-popup" role="group" aria-label={name}>{children}</div>
  </details>;
}

const place = (s: Seat) => s.place === "local" ? s.model ?? "Private, on this computer" : s.by + (s.model ? " · " + modelName(s.model) : "");

export function ComposerMenus({ draft, update, focus, attach, setup, seats, choice, choose, table, web, setWeb, about, look }: {
  draft: Draft;
  update: (next: Draft) => void;
  focus: () => void;
  attach: () => void;
  setup: () => void;
  seats: Seat[];
  choice: Choice;
  choose: (next: Choice) => void;
  table: boolean;
  /** Whether assistants may search the web for this question. */
  web: boolean;
  setWeb: (on: boolean) => void;
  /** What is picked to look into, and how to change it. Absent for someone who cannot. */
  about: About | null;
  look?: ((next: About | null) => void) | undefined;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const count = draft.sources.length + draft.pictures.length;
  const asked = chosen(draft.mode, choice, seats);
  const ready = seats.filter(s => s.ready);
  const blocked = (m: Mode) =>
    m === "council" && ready.length < 2 ? "Needs two assistants that are ready." :
      m === "deep" && !ready.some(s => s.web) ? "Needs an assistant that can search the web." :
        m !== "chat" && table ? "A table lookup answers by itself." : undefined;
  const label = table ? "Table lookup" : asked.length ? names(asked) : ready.length ? "Choose an assistant" : "Set up an assistant";
  function toggle(s: Seat) {
    if (draft.mode === "chat") return;
    const ids = asked.map(a => a.id);
    choose({ ...choice, [draft.mode]: ids.includes(s.id) ? ids.filter(id => id !== s.id) : [...ids, s.id].slice(0, 4) });
  }
  return <>
    <button type="button" className="chat-attach" onClick={attach} aria-label={count ? `Attach files, ${count} attached` : "Attach files"} title="Attach files, or drop or paste them here">
      <span aria-hidden="true">＋</span>{count || ""}
    </button>
    {look && draft.mode !== "deep" && !table && <LookInto about={about} choose={look} />}
    <div className="chat-modes" role="group" aria-label="How to answer">
      {(Object.keys(MODES) as Mode[]).map(m => {
        const why = blocked(m);
        return <button type="button" key={m} aria-pressed={draft.mode === m} disabled={!!why} title={why ?? MODES[m].hint}
          onClick={() => { update({ ...draft, mode: m }); focus(); }}>{MODES[m].name}</button>;
      })}
    </div>
    <Menu trigger={menu} name="Assistant" label={label}>
      {draft.mode === "chat" ? seats.map(s =>
        <button type="button" className="chat-row" key={s.id} disabled={!s.ready} aria-pressed={asked[0]?.id === s.id}
          onClick={() => {
            choose({ ...choice, chat: s.id });
            if (menu.current) menu.current.open = false;
            focus();
          }}><strong>{s.name}</strong>{s.ready ? place(s) : s.note ?? "Not ready"}</button>) :
        <>
          <p>{MODES[draft.mode].hint}</p>
          {seats.filter(s => draft.mode !== "deep" || s.web).map(s => <label className="chat-row chat-pick" key={s.id}>
            <input type="checkbox" checked={asked.some(a => a.id === s.id)} disabled={!s.ready} onChange={() => toggle(s)} />
            <span><strong>{s.name}</strong>{s.ready ? place(s) : s.note ?? "Not ready"}</span>
          </label>)}
          {draft.mode === "council" && <label className="chat-row chat-pick">
            <input type="checkbox" checked={choice.challenge} onChange={() => choose({ ...choice, challenge: !choice.challenge })} />
            <span><strong>Second round</strong>Each one tests the other answers, with names hidden. Takes about twice as long.</span>
          </label>}
          {draft.mode === "deep" && !!asked.length && <p>{asked[0]!.name} leads and writes the report.</p>}
        </>}
      <button className="link" type="button" onClick={() => { if (menu.current) menu.current.open = false; setup(); }}>Set up assistants</button>
    </Menu>
    {draft.mode !== "deep" && !table && !about && asked.some(s => s.web) &&
      <button type="button" className="chat-web" aria-pressed={web} title={web ? "Web search is on" : "Web search is off"}
        onClick={() => setWeb(!web)}>Web</button>}
  </>;
}
