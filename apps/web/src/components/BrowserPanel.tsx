import { createContext, type FormEvent, useContext, useEffect, useRef, useState } from "react";
import { CloseX } from "./CloseX.js";
import { PanelFullToggle, SidePanel, useWidePanel } from "./SidePanel.js";
import { readWebAddress } from "../lib/webAddress.js";
import "./browser-panel.css";

/**
 * Opens a web page in the side panel (owner, 2026-11-25: the panel should open "browser,
 * documents, PDF, markdown"). Links in the files a card made (markdown outputs) land here instead of a new window;
 * the page stays where it was. Provided by the shell; undefined outside one (links open a new tab).
 */
export const BrowserPanelContext = createContext<((url?: string) => void) | undefined>(undefined);

export function useBrowserPanel() {
  return useContext(BrowserPanelContext);
}

/**
 * What a page may do inside the frame. Its own origin (allow-same-origin) keeps sign-ins and
 * scripts working on the site itself; it never gets Control Rod's origin, because Control Rod's own
 * pages are refused (readWebAddress). No top navigation: a page cannot replace the app. Pop-ups leave
 * the sandbox so a "Sign in" window works like a normal tab.
 */
export const BROWSER_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads";

/**
 * A browser in the side panel: an address, the page, Reload and Open in new tab. Calm by design: a
 * title, one plain line, one primary step (Go). Some sites refuse to be shown inside another app and
 * leave the frame blank; the line under the address says so and the new-tab link is always there.
 */
export function BrowserPanel({ url, request = 0, onClose }: { url: string | undefined; request?: number; onClose: () => void }) {
  // Each ask is a new label, so a link clicked in a card that sits over the browser brings the
  // browser back on top with the new page (SidePanel promotes on a new label).
  return (
    <SidePanel label={`Web page ${request}`} onClose={onClose}>
      <BrowserView url={url} request={request} onClose={onClose} />
    </SidePanel>
  );
}

function BrowserView({ url: asked, request, onClose }: { url: string | undefined; request: number; onClose: () => void }) {
  // A page wants the panel's width, as a file does.
  useWidePanel();
  const start = asked ? readWebAddress(asked) : undefined;
  const [shown, setShown] = useState<{ url: string; host: string } | undefined>(start?.ok ? start : undefined);
  const [typed, setTyped] = useState(asked ?? "");
  const [problem, setProblem] = useState<string | undefined>(start && !start.ok ? start.reason : undefined);
  const [loads, setLoads] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLElement>(null);

  // A new link opened while the panel is up replaces the page; the same link asked again goes back
  // to it (the person may have browsed away inside the panel).
  const firstAsk = useRef(request);
  useEffect(() => {
    if (request === firstAsk.current || !asked) return;
    const r = readWebAddress(asked);
    setTyped(asked);
    setProblem(r.ok ? undefined : r.reason);
    if (!r.ok) return;
    setShown(r);
    setLoads((n) => n + 1);
  }, [asked, request]);
  useEffect(() => setLoaded(false), [shown?.url, loads]);
  // Nothing to show yet: the address is the one thing to do. A page: focus the panel, not the field.
  useEffect(() => {
    if (shown) rootRef.current?.focus();
    else input.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = (e: FormEvent) => {
    e.preventDefault();
    const r = readWebAddress(typed);
    if (!r.ok) {
      setProblem(r.reason);
      return;
    }
    setProblem(undefined);
    setTyped(r.url);
    if (r.url === shown?.url) setLoads((n) => n + 1);
    else setShown(r);
  };

  const status = problem ?? (shown ? (loaded ? "Page open. Close it to go back to what you had." : "Opening the page…") : "Type a web address to open it here.");
  return (
    <aside ref={rootRef} tabIndex={-1} className="bd-drawer bd-cockpit bd-calm browser-panel" aria-label="Web page">
      <div className="bd-calm-head">
        <div className="bd-calm-titles">
          <h2 className="bd-calm-title">{shown?.host ?? "Web page"}</h2>
          <p className="bd-calm-meta small muted" role="status" data-problem={problem ? "" : undefined}>
            {status}
          </p>
        </div>
        <PanelFullToggle />
        <CloseX onClose={onClose} label="Close web page" />
      </div>
      <form className="browser-bar" onSubmit={go}>
        <input
          ref={input}
          className="browser-address mono"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-label="Web address"
          placeholder="example.com or localhost:5173"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button type="submit" className="btn primary small">
          Go
        </button>
        {shown && (
          <button type="button" className="btn ghost small" onClick={() => setLoads((n) => n + 1)} title="Load the page again">
            Reload
          </button>
        )}
        {shown && (
          <a className="small browser-newtab" href={shown.url} target="_blank" rel="noreferrer noopener">
            Open in new tab
          </a>
        )}
      </form>
      {shown ? (
        <>
          <p className="small muted browser-note">Page blank? Some sites block this view. Use Open in new tab.</p>
          <iframe
            key={`${shown.url}#${loads}`}
            className="browser-frame"
            title={`Web page: ${shown.host}`}
            src={shown.url}
            sandbox={BROWSER_SANDBOX}
            referrerPolicy="no-referrer"
            allow=""
            onLoad={() => setLoaded(true)}
          />
        </>
      ) : (
        <div className="browser-empty small muted">
          <p>Links in a card's files open here, beside your work. Hold Cmd or Ctrl as you click for a new tab.</p>
        </div>
      )}
    </aside>
  );
}
