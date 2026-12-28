import type { ReactNode, RefObject } from "react";
import { usePopover } from "../../lib/popover.js";
import { providerName, providerNames, type Depth } from "./client.js";
import type { Draft } from "./session.js";

export const depths: Record<Depth, string> = {
  auto: "Choose from the question and attached sources.",
  quick: "Reply directly, without looking up sources.",
  grounded: "Find passages in the text you attach.",
  research: "Compare attached texts. No public search.",
  council: "Two fresh answers on the same local runtime. No history, synthesis or formal review.",
};

type Popup = RefObject<HTMLDetailsElement | null>;
function Menu({ trigger, name, label, children }: {
  trigger: Popup;
  name: string;
  label: string;
  children: ReactNode;
}) {
  usePopover(trigger);
  return <details ref={trigger} className="chat-menu" onKeyDown={e => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.open = true;
    const items = [...el.querySelectorAll<HTMLButtonElement>("button:enabled")];
    if (!items.length) return;
    const i = items.findIndex(item => item === document.activeElement);
    if (e.key === "End" || (i < 0 && e.key === "ArrowUp")) items.at(-1)?.focus();
    else if (e.key === "Home") items[0]?.focus();
    else items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  }}>
    <summary role="button" aria-label={name + " · " + label} title={name + " · " + label}>
      <span>{label}</span><span aria-hidden="true">▾</span>
    </summary>
    <div className="chat-popup" role="group" aria-label={name}>{children}</div>
  </details>;
}

export function openMenu(trigger: Popup) {
  if (!trigger.current) return;
  trigger.current.open = true;
  (trigger.current.querySelector<HTMLButtonElement>("button[aria-pressed=true]:enabled") ??
    trigger.current.querySelector<HTMLButtonElement>("button:enabled"))?.focus();
}

export function ComposerMenus({ draft, update, focus, attach, setup, primary, second, providers, selected, depthMenu, modelMenu, table }: {
  draft: Draft;
  update: (next: Draft) => void;
  focus: () => void;
  attach: () => void;
  setup: () => void;
  providers: string[] | undefined;
  selected: string[];
  primary: string;
  second: string | undefined;
  depthMenu: Popup;
  modelMenu: Popup;
  table: boolean;
}) {
  const count = draft.sources.length;
  const council = draft.depth === "council";
  const route = table ? "TSV · No model" : providers ? "Subscription · " + (providerNames(selected) || "Choose provider") : council ? "2 local models" :
    primary ? "Local · " + (draft.seat === "challenger" && second ? second : primary) : "No model";
  const choose = (next: Draft) => {
    if (depthMenu.current) depthMenu.current.open = false;
    if (modelMenu.current) modelMenu.current.open = false;
    update(next);
    focus();
  };
  function unavailable(d: Depth) {
    if (d === "auto") return;
    if (table) return "A TSV uses Auto for a direct lookup.";
    if (!primary) return providers ? "No providers configured." : "Set up a local model first.";
    if (d === "quick" && count) return "Remove sources to use Quick.";
    if (d === "council" && !second) return providers ? "Requires two different providers." : "Requires two different local models.";
  }
  return <>
    <button type="button" className="chat-attach" onClick={attach}>
      <span aria-hidden="true">＋</span>{count ? count + (count === 1 ? " source" : " sources") : "Sources"}
    </button>
    <Menu trigger={depthMenu} name="Depth" label={draft.depth[0]!.toUpperCase() + draft.depth.slice(1)}>
      <h3>Depth for the next message</h3>
      {(Object.keys(depths) as Depth[]).map(depth => {
        const why = unavailable(depth);
        return <button type="button" className="chat-row" key={depth} disabled={!!why} aria-pressed={draft.depth === depth}
          onClick={() => choose({ ...draft, depth, seat: depth === "council" ? "primary" : draft.seat,
            ...(providers && council !== (depth === "council") ? { destinations: providers.slice(0, depth === "council" ? 2 : 1) } : {}) })}>
          <strong>{depth[0]!.toUpperCase() + depth.slice(1)}</strong>
          {why ?? (providers && depth === "council" ? "Ask two or more providers separately. No chat history or formal review." : depths[depth])}
        </button>;
      })}
    </Menu>
    <Menu trigger={modelMenu} name={providers && !table ? "Provider" : "Model"} label={route}>
      <h3>{providers && !table ? "Provider" : "Model"} for the next message</h3>
      {table ? <p>Direct lookup on the server. No model receives the table.</p> :
        providers ? <>
          {council && <p>Choose at least two providers. Remove and reselect to change the order.</p>}
          {providers.map(id => {
            const index = selected.indexOf(id);
            return <button key={id} type="button" className="chat-row" aria-pressed={index >= 0}
              onClick={() => {
                if (council) update({ ...draft, destinations: index < 0 ? [...selected, id] : selected.filter(p => p !== id) });
                else choose({ ...draft, destinations: [id] });
              }}><strong>{providerName(id)}</strong>{council && index >= 0 && "Pass " + (index + 1)}</button>;
          })}
          {council && <button type="button" className="btn small" onClick={() => choose(draft)}>Done</button>}
          <p>Review before sending. Subscription quota and charges may apply.</p>
        </> : council ? <p>{primary} and {second} answer separately using the same local runtime. Choose a different depth for a single answer.</p> :
        <>
          {primary ? <button type="button" className="chat-row" aria-pressed={!second || draft.seat !== "challenger"} onClick={() => choose({ ...draft, seat: "primary" })}>
            <strong>{primary}</strong>Default local model
          </button> : <p>No local model configured. You can still inspect sources and look up a TSV row.</p>}
          {second ? <button type="button" className="chat-row" aria-pressed={draft.seat === "challenger"} onClick={() => choose({ ...draft, seat: "challenger" })}>
            <strong>{second}</strong>Second local model · one answer
          </button> : <p>A second model is needed for Council and second opinions.</p>}
          {second && <p className="small">Only earlier replies from the selected model can be used.</p>}
          <button className="link" type="button" onClick={() => { if (modelMenu.current) modelMenu.current.open = false; setup(); }}>Local model setup</button>
        </>}
      <p className="small">Only explicitly attached sources · No public search</p>
    </Menu>
  </>;
}
