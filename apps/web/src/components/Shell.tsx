import { BrowserPanel, BrowserPanelContext } from "./BrowserPanel.js";
import { type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CloseX } from "./CloseX.js";
import { AgentUpdates } from "./AgentUpdates.js";
import { TerminalSignHint } from "./TerminalSignHint.js";
import { UpdateNotice } from "./UpdateNotice.js";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { Session } from "../api/types.js";
import { BrandMark } from "../pages/SignIn.js";
import { ScramBanner, useScrams } from "../features/office/Scram.js";
import { rodState } from "../features/office/plant-instruments.js";
import { lockFrom, lockedFor, ScramLockContext } from "../lib/scramLock.js";
import { usePresenting } from "../lib/presenting.js";
import { useLiveStatus } from "../lib/live.js";
import { useLook } from "../lib/kind.js";
import { MODE_COPY, saveMode, useMode, type EngineeringMode } from "../lib/mode.js";
import {
  hydrateServerProjects,
  selectProject,
  switchModeAndSyncProject,
  useActiveProject,
  useProjects,
  WorkspaceProjectUser,
} from "../lib/projects.js";
import { ChatRail } from "../features/chat/Panels.js";
import { ChatSession, Destinations, useDestinations } from "../features/chat/session.js";
import { CHAT_PLACE, MORE_GROUPS, PLACES, type Place } from "../places/places.js";
import { ActiveRuns } from "./ActiveRuns.js";
import { ControlRoomToggle } from "./ControlRoomToggle.js";
import { RailProjects } from "./RailProjects.js";
import { clearDrafts } from "../lib/drafts.js";
import { needsByProject } from "../lib/projects.js";
import { closeAllPopovers, usePopover } from "../lib/popover.js";
import { ScramSwitch } from "./ScramSwitch.js";
import { CommandPalette } from "./CommandPalette.js";
import { resumeKey } from "../features/chat/restoration.js";
import { NewWorkModal } from "./NewWorkModal.js";
import { ProjectModal } from "./ProjectModal.js";
import { ShortcutHelp } from "./ShortcutHelp.js";
import { OPEN_MODAL, singleKeysOn, useSingleKeysOn } from "../lib/singleKeys.js";
import { attentionKey } from "../lib/attention.js";
import { nextWaiting } from "../lib/nextWaiting.js";
import { useAttentionSignals } from "../lib/useAttentionSignals.js";
import { adoptSession, sessionGeneration, stillCurrent } from "../lib/session.js";
import { mayRecordSetup, useFirstRunSetup } from "../lib/firstRun.js";
import { readString, writeString } from "../lib/storage.js";
import { usePhoneViewport } from "../lib/phoneViewport.js";
import { PHONE_QUERY, useMedia } from "../lib/useMedia.js";
import { SidePanelProvider, SidePanelSlot, useSidePanelHost } from "./SidePanel.js";
import { CardPanelContext, runFromHash, type CardOpen } from "./CardPanel.js";
import { NewWorkContext, type NewWorkPrefill } from "../lib/newWork.js";
import { BoardReviewDrawer } from "../features/board/BoardReviewDrawer.js";
import { SIDE_MAX_PX, SIDE_MIN_PX, loadSideWidth, saveSideWidth } from "../lib/sidePanelLayout.js";
import { Group, Panel, Separator, usePanelRef, type PanelSize } from "react-resizable-panels";
import {
  RAIL_DEFAULT_PX,
  RAIL_MAX_PX,
  RAIL_MIN_PX,
  loadRailLayout,
  saveRailLayout,
} from "../lib/railLayout.js";
import "./shell.css";

const COLLAPSED_GROUPS_KEY = "cr.nav-collapsed";

function loadCollapsedGroups(): Record<string, boolean> {
  const raw = readString(COLLAPSED_GROUPS_KEY);
  if (!raw) return { More: true };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { More: true };
    // More starts folded; only a saved choice for More opens it (older saves named other groups).
    const more = (parsed as Record<string, unknown>).More;
    return { More: typeof more === "boolean" ? more : true };
  } catch {
    return { More: true };
  }
}

const MODES: { id: EngineeringMode; label: string }[] = [
  { id: "software", label: "Software" },
  { id: "capital-projects", label: "Capital Projects" },
  { id: "nuclear-grade", label: "Nuclear-Grade" },
];

/**
 * Whether the SCRAM the lamp describes is still stopping (its stop not yet recorded): an organization
 * SCRAM if one holds, else the project SCRAMs, else drills. Matches what rodState captions.
 */
function scramStopping(scrams: readonly { scram: { scope: string; drill?: boolean }; stopped?: unknown }[] | undefined): boolean {
  const list = scrams ?? [];
  const real = list.filter((x) => !x.scram.drill);
  const org = real.find((x) => x.scram.scope === "organization");
  const described = org ? [org] : real.length > 0 ? real : list;
  return described.some((x) => !x.stopped);
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The daily places: the rail's list and the phone's bottom bar. Every other place sits under More. */
const DAILY_PLACES = PLACES.filter((p) => p.group === "Daily");
const SETUP_PLACE = PLACES.find((p) => p.to === "/setup");

/**
 * The daily list. Until setup is confirmed, Setup sits in it too, so a first run never has to open
 * More to find it.
 */
function dailyPlaces(setupPending: boolean): Place[] {
  return setupPending && SETUP_PLACE ? [...DAILY_PLACES, SETUP_PLACE] : DAILY_PLACES;
}

/**
 * The places under More, by group. On a wide screen the top bar's Control room button is its one
 * entry, so the rail leaves it out; on a phone that button is hidden and More carries it.
 */
function moreGroups(shown: readonly Place[], omit: readonly string[] = []) {
  return MORE_GROUPS.map((group) => ({
    group,
    items: PLACES.filter((p) => p.group === group && !shown.includes(p) && !omit.includes(p.to)),
  })).filter((g) => g.items.length > 0);
}

/** Today lists what needs you, so the waiting count sits beside it in the daily list and beside the Inbox under More. */
const COUNTS_NEEDS = new Set(["/today", "/inbox"]);

/** The Inbox count beside its place: nothing when empty, and a mark when the Inbox could not be read. */
function InboxBadge({ needs, failed }: { needs: number; failed: boolean }) {
  if (failed) {
    return (
      <span className="badge" data-error="" aria-label="Inbox could not be read" title="Inbox could not be read">
        !
      </span>
    );
  }
  if (needs <= 0) return null;
  return (
    <span className="badge" aria-label={`${needs} waiting on you`}>
      {needs}
    </span>
  );
}

/**
 * The phone's navigation: Today, Board, Terminals and More along the bottom, each at least 44 px
 * tall. More opens a sheet with every other place, the engineering mode, search, runs and sign out.
 */
function PhoneBar({
  needs,
  inboxFailed,
  setupPending,
  moreOpen,
  setMoreOpen,
  mode,
  projectUser,
  user,
  pendingSignOut,
  onSignOut,
  onSignOutEverywhere,
  onSearch,
  onNewProject,
}: {
  needs: number;
  inboxFailed: boolean;
  setupPending: boolean;
  moreOpen: boolean;
  setMoreOpen: (open: boolean) => void;
  mode: EngineeringMode;
  projectUser: string | undefined;
  user: string | undefined;
  pendingSignOut: boolean;
  onSignOut: () => void;
  onSignOutEverywhere: () => void;
  onSearch: () => void;
  /** Opens the workspace project form; on a phone the rail's "+" is gone, so More carries it. */
  onNewProject: () => void;
}) {
  const moreBtn = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!moreOpen) return;
    sheet.current?.querySelector<HTMLElement>("a, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" && sheet.current) {
        // A modal sheet keeps Tab inside itself: wrap from the last control to the first and back.
        const items = [...sheet.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
        if (items.length === 0) return;
        const first = items[0]!;
        const last = items[items.length - 1]!;
        const at = document.activeElement;
        if (!sheet.current.contains(at)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && at === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && at === last) {
          e.preventDefault();
          first.focus();
        }
        return;
      }
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      setMoreOpen(false);
      moreBtn.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moreOpen, setMoreOpen]);
  const bar = dailyPlaces(setupPending);
  return (
    <>
      {moreOpen && (
        <div className="more-scrim" onClick={() => { setMoreOpen(false); moreBtn.current?.focus(); }}>
          <div
            ref={sheet}
            className="more-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="More"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="more-head">
              <span className="more-title">More</span>
              <CloseX onClose={() => { setMoreOpen(false); moreBtn.current?.focus(); }} label="Close menu" />
            </div>
            <ul className="more-list">
              {moreGroups(bar).map(({ group, items }) => {
                return (
                  <li key={group}>
                    <span className="more-group">{group}</span>
                    <ul>
                      {items.map((p) => (
                        <li key={p.to}>
                          <Link to={p.to} className="more-link" activeProps={{ "aria-current": "page" }}>
                            {p.label}
                            {p.to === "/inbox" && <InboxBadge needs={needs} failed={inboxFailed} />}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
            <div className="more-tools">
              <button type="button" className="btn small" onClick={onSearch}>
                Search
              </button>
              <button type="button" className="btn small" onClick={onNewProject}>
                New project
              </button>
              <ActiveRuns />
            </div>
            <div className="more-mode seg" role="group" aria-label="Engineering mode">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={mode === m.id ? "active" : ""}
                  aria-pressed={mode === m.id}
                  onClick={() => switchModeAndSyncProject(projectUser, m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div className="more-foot">
              <span className="user-chip">
                <span className="rail-avatar" aria-hidden="true">
                  {userInitial(user)}
                </span>
                <span>{user ?? "Signed in"}</span>
              </span>
              <button type="button" className="btn small" disabled={pendingSignOut} onClick={onSignOut}>
                Sign out
              </button>
              <button type="button" className="btn small" disabled={pendingSignOut} onClick={onSignOutEverywhere}>
                Sign out everywhere
              </button>
            </div>
          </div>
        </div>
      )}
      <nav aria-label="Primary" className="bottom-bar">
        {bar.map((p) => (
          <Link
            key={p.to}
            to={p.to}
            className="bar-link"
            activeOptions={{ exact: p.to === "/" }}
            activeProps={{ className: "bar-link active", "aria-current": "page" }}
          >
            <BarGlyph to={p.to} />
            <span>{p.label}</span>
            {p.to === "/today" && <InboxBadge needs={needs} failed={inboxFailed} />}
          </Link>
        ))}
        <button
          ref={moreBtn}
          type="button"
          className={moreOpen ? "bar-link active" : "bar-link"}
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          onClick={() => setMoreOpen(!moreOpen)}
        >
          <BarGlyph to="more" />
          <span>More</span>
        </button>
      </nav>
    </>
  );
}

/** One plain stroke glyph per bar place: geometry drawn for this app, never a vendor mark. */
function BarGlyph({ to }: { to: string }) {
  const d: Record<string, string> = {
    "/": "M3 4h4v12H3ZM8.5 4h3v8h-3ZM13 4h4v5h-4Z",
    "/terminals": "M3 4.5h14v11H3ZM6 8l2.5 2L6 12M10.5 12.5H14",
    "/setup": "M10 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM10 3v2M10 15v2M3 10h2M15 10h2M5 5l1.4 1.4M13.6 13.6 15 15M5 15l1.4-1.4M13.6 6.4 15 5",
    "/today": "M3.5 5h13v11h-13ZM3.5 8.5h13M7 3v3M13 3v3",
    more: "M4.5 10h.01M10 10h.01M15.5 10h.01",
  };
  return (
    <svg className="bar-glyph" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d={d[to] ?? d["more"]!} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** One place in the rail: its label, and a count beside it where it has one. */
function PlaceLink({ place, badge }: { place: Place; badge: ReactNode }) {
  return (
    <Link
      to={place.to}
      className="place-link"
      activeOptions={{ exact: place.to === "/" }}
      activeProps={{ className: "place-link active", "aria-current": "page" }}
    >
      <span>{place.label}</span>
      {badge}
    </Link>
  );
}

function userInitial(name: string | undefined): string {
  const s = (name ?? "U").trim();
  return (s[0] ?? "U").toUpperCase();
}

/**
 * The shell (specification 12; plan task 3.1): a resizable, collapsible navigation rail + operational topbar +
 * scrollable workspace, Inbox count, mode/look switchers, and command palette (Ctrl+K / Cmd+K).
 */
export function Shell({ session, children }: { session: Session; children: ReactNode }) {
  return (
    <WorkspaceProjectUser value={session.signed_in ? session.user : undefined}>
      <ChatSession><WorkspaceShell session={session}>{children}</WorkspaceShell></ChatSession>
      <TerminalSignHint />
    </WorkspaceProjectUser>
  );
}

/** Room for the page and the side panel side by side; narrower, the panel slides over the page. */
const SIDE_DOCK_QUERY = "(min-width: 1180px)";
/** The page keeps at least this much beside the side panel. */
const PAGE_MIN_PX = 420;

function WorkspaceShell({ session, children }: { session: Session; children: ReactNode }) {
  const qc = useQueryClient();
  const projectUser = useContext(WorkspaceProjectUser);
  // Only what waits on this person counts (OV-01); work waiting on someone else never does.
  const inbox = useQuery({ queryKey: ["inbox", session.user ?? "", "badge"], queryFn: () => api.inbox() });
  const serverProjects = useQuery({
    queryKey: ["workspace-projects", projectUser],
    queryFn: () => api.workspaceProjects(),
    enabled: Boolean(projectUser),
    retry: false,
  });
  // The trip pulses stop while the tab is hidden, as the plant's own motion does (OfficeStage useVisible).
  const [tabHidden, setTabHidden] = useState(() => document.visibilityState === "hidden");
  useEffect(() => {
    const on = () => setTabHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  useEffect(() => {
    if (serverProjects.data) {
      hydrateServerProjects(projectUser, serverProjects.data);
    }
  }, [projectUser, serverProjects.data]);
  const needs = inbox.data?.items.length ?? 0;
  // The next thing waiting on this person, from any screen: N, the rail's button and the palette open
  // it. After a failed read the Inbox badge says so, and nothing is offered from the old list.
  const [lastOpened, setLastOpened] = useState<string | undefined>(undefined);
  const nextItem = inbox.isError ? undefined : nextWaiting(inbox.data?.items ?? [], lastOpened);
  // Which projects those items sit in, for the rail's marks. The list of cards is read only when
  // something waits; both reads are the ones the Board and Inbox already share.
  const waitingCards = inbox.data?.items.flatMap((i) => (i.package_id ? [i.package_id] : [])) ?? [];
  const cardList = useQuery({ queryKey: ["packages"], queryFn: () => api.packages(), enabled: waitingCards.length > 0 });
  const needsYou = needsByProject(waitingCards, cardList.data);
  // The same read the first-run redirect makes (lib/firstRun.ts): until setup is confirmed, Setup sits
  // with the daily places.
  const setupRead = useQuery({ queryKey: ["setup"], queryFn: api.setup });
  const setupUnconfirmed = setupRead.data?.confirmed === false;
  // Only for someone who may confirm it, as the first-run redirect decides: anyone else would see Setup
  // stuck in their daily list with nothing they could do there.
  const setupAdmin = useQuery({ queryKey: ["admin"], queryFn: api.admin, enabled: setupUnconfirmed });
  const setupPending =
    setupUnconfirmed && !setupAdmin.isLoading && mayRecordSetup(setupAdmin.data, setupAdmin.error);
  const daily = dailyPlaces(setupPending);
  // A failed read is not an empty Inbox: the badge says it could not count, rather than showing nothing.
  const inboxFailed = inbox.isError && !inbox.data;
  // SCRAM is app-wide (control room redesign, section 6.6): one read feeds the banner, the SCRAM lamp,
  // the frame and the locks, on every screen.
  const presenting = usePresenting();
  const scramRead = useScrams(presenting);
  const scrams = scramRead.data?.scrams;
  const lock = useMemo(() => lockFrom(scrams), [scrams]);
  const rods = rodState({ data: scramRead.data, failed: scramRead.isError, at: scramRead.dataUpdatedAt });
  const scramKind = scrams === undefined ? "unknown" : scrams.some((x) => !x.scram.drill) ? "trip" : scrams.length > 0 ? "drill" : "clear";
  const live = useLiveStatus();
  const [palette, setPalette] = useState(false);
  const [newWorkOpen, setNewWorkOpen] = useState(false);
  const [newWorkPrefill, setNewWorkPrefill] = useState<NewWorkPrefill | undefined>(undefined);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(loadCollapsedGroups);
  function toggleMore() {
    setCollapsedGroups((prev) => {
      const next = { ...prev, More: !prev["More"] };
      writeString(COLLAPSED_GROUPS_KEY, JSON.stringify(next));
      return next;
    });
  }
  const [helpOpen, setHelpOpen] = useState(false);
  const phone = useMedia(PHONE_QUERY);
  // Details open in one side panel (components/SidePanel.tsx): a resizable pane beside the page when
  // there is room for both, sliding over the page from the right when there is not.
  const sideDocked = useMedia(SIDE_DOCK_QUERY) && !phone;
  const side = useSidePanelHost(sideDocked);
  const sideUser = session.signed_in ? session.user : undefined;
  const sidePanel = usePanelRef();
  // A file open in the panel widens it as far as the page allows; closing the file returns the
  // person's own width. Neither is saved: only their drags are.
  useEffect(() => {
    if (!side.open || !sideDocked || side.full) return;
    const frame = window.requestAnimationFrame(() => {
      const p = sidePanel.current;
      const group = document.querySelector<HTMLElement>(".work-panes");
      if (!p || !group) return;
      const own = loadSideWidth(sideUser);
      const room = group.getBoundingClientRect().width - PAGE_MIN_PX;
      const target = side.wide ? Math.max(own, Math.min(SIDE_MAX_PX, room)) : own;
      try {
        p.resize(`${Math.round(target)}px`);
      } catch {
        // The panel registers with its group a frame after it mounts; the next change retries.
      }
    });
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [side.wide, side.full]);
  function persistSideSoon(chosen: boolean) {
    if (!chosen) return;
    // As with the rail, the panel's own size reads the new value on the next task.
    window.setTimeout(() => {
      const p = sidePanel.current;
      if (p) saveSideWidth(sideUser, p.getSize().inPixels);
    }, 0);
  }
  // The desktop rail: drag its edge to widen or narrow it, or tuck it away with the top bar's button
  // or `[`. Width and tucked state are this person's own, kept in this browser (lib/railLayout.ts).
  const railUser = session.signed_in ? session.user : undefined;
  const [railStart] = useState(() => loadRailLayout(railUser));
  const railPanel = usePanelRef();
  const keysOn = useSingleKeysOn();
  // The width the person chose. Only their own drags, key presses, double-clicks and the toggle change
  // it: a narrow window that squeezes the rail for the workspace's minimum never does.
  const railWidth = useRef(railStart.width);
  const [railCollapsed, setRailCollapsed] = useState(railStart.collapsed);
  function onRailResize(size: PanelSize) {
    setRailCollapsed(size.inPixels < 1);
  }
  // The library reports a finished layout before the panel's own size reads the new value: read it on
  // the next task, once it does.
  // Hiding or showing with the toggle, `[` or Enter on the handle saves visibility only: a rail
  // reopened in a narrow window may be squeezed, and that squeeze is not the person's choice. A drag
  // (including one that drags a hidden rail open) saves the width it ends at.
  function persistRailSoon(chosen: boolean) {
    if (!chosen) return;
    window.setTimeout(() => {
      const panel = railPanel.current;
      if (!panel) return;
      const collapsed = panel.isCollapsed();
      // Drags and arrow keys are the only user-driven layout changes left here (the toggle, `[` and
      // Enter on the handle go through toggleRail): the width they leave open is the chosen one.
      if (!collapsed) railWidth.current = panel.getSize().inPixels;
      saveRailLayout(railUser, { width: railWidth.current, collapsed });
    }, 0);
  }
  function toggleRail() {
    const panel = railPanel.current;
    if (!panel) return;
    if (panel.isCollapsed()) {
      panel.resize(`${Math.max(railWidth.current, RAIL_MIN_PX)}px`);
    } else {
      // Focus inside a rail about to go inert would be stranded: hand it to the toggle first.
      const railEl = document.getElementById("cr-rail");
      if (railEl && document.activeElement && railEl.contains(document.activeElement)) {
        document.querySelector<HTMLElement>(".rail-toggle")?.focus();
      }
      panel.collapse();
    }
    // Showing or hiding never changes the chosen width: a rail reopened in a narrow window may be
    // squeezed, and that squeeze is not the person's choice.
    window.setTimeout(() => {
      const p = railPanel.current;
      if (!p) return;
      saveRailLayout(railUser, { width: railWidth.current, collapsed: p.isCollapsed() });
    }, 0);
  }
  // The panel's default stays the app's default, so double-clicking the edge resets to it (the library's
  // behaviour); the person's saved layout is applied before the first paint.
  useLayoutEffect(() => {
    if (phone) return;
    const saved = loadRailLayout(railUser);
    railWidth.current = saved.width;
    let frame = 0;
    let tries = 0;
    const apply = () => {
      const panel = railPanel.current;
      if (!panel) return;
      try {
        // Open at the saved width first even when it is hidden, so every way of showing it again
        // (the toggle, `[`, Enter on the handle) comes back at that width.
        if (saved.width !== RAIL_DEFAULT_PX) panel.resize(`${saved.width}px`);
        if (saved.collapsed) panel.collapse();
      } catch {
        // A rail that comes back after a phone-width window is registered with its group a frame
        // later than on first load: try again on the next frames.
        if (++tries < 10) frame = window.requestAnimationFrame(apply);
      }
    };
    apply();
    return () => window.cancelAnimationFrame(frame);
    // On mount, and again when a phone-width window widens and the rail comes back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone]);
  // Crossing the phone breakpoint removes the rail, its handle and toggle (or the phone's own bars).
  // If focus sat on one of them it would fall to the page: note it during the render that flips the
  // layout and hand focus to the workspace once the new layout is in place.
  const lastPhone = useRef(phone);
  const focusedAtFlip = useRef<Element | null>(null);
  if (lastPhone.current !== phone) {
    lastPhone.current = phone;
    focusedAtFlip.current = typeof document === "undefined" ? null : document.activeElement;
  }
  useLayoutEffect(() => {
    const was = focusedAtFlip.current;
    focusedAtFlip.current = null;
    // Whatever control the new layout removed (rail, handle, toggle, Search, runs, the phone's bars),
    // focus goes to the workspace; a control that stayed keeps it.
    if (was && was !== document.body && !was.isConnected) document.getElementById("main")?.focus();
  }, [phone]);
  const toggleRailRef = useRef(toggleRail);
  toggleRailRef.current = toggleRail;
  // Enter on the handle hides or shows the rail like the toggle does, at the saved width, instead of
  // the library's own memory of the last width that fit. Caught on the group in the capture phase so
  // it runs before the handle's own listener; focus stays on the handle.
  const groupCleanup = useRef<(() => void) | null>(null);
  const groupElRef = useCallback((el: HTMLDivElement | null) => {
    groupCleanup.current?.();
    groupCleanup.current = null;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.target instanceof Element) || !e.target.classList.contains("rail-sep")) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) toggleRailRef.current();
    };
    el.addEventListener("keydown", onKey, true);
    groupCleanup.current = () => el.removeEventListener("keydown", onKey, true);
  }, []);
  const phoneRef = useRef(phone);
  phoneRef.current = phone;
  const [moreOpen, setMoreOpen] = useState(false);
  const navigate = useNavigate();
  const shortcut = isMac() ? "⌘K" : "Ctrl K";
  const look = useLook();
  const mode = useMode();
  const projects = useProjects();
  const activeProject = useActiveProject();
  const activeProjectMode = activeProject?.mode;
  useEffect(() => {
    if (activeProjectMode) saveMode(activeProjectMode);
  }, [activeProjectMode]);
  const newLock = lockedFor(lock, activeProject);
  const newLocked = useRef(false);
  newLocked.current = newLock.locked;
  // The one way a page opens New Work (lib/newWork.ts): the same lock as the rail's button.
  const openNewWork = useCallback((prefill?: NewWorkPrefill) => {
    if (newLocked.current) return;
    setNewWorkPrefill(prefill);
    setNewWorkOpen(true);
  }, []);
  const modeProjects = projects.filter((p) => p.mode === mode);
  const modeCopy = MODE_COPY[mode];
  const path = useRouterState({ select: (st) => st.location.pathname });
  const handoff = newWorkPrefill?.fromChat;
  const expired = !!handoff && (handoff.scope !== resumeKey(railUser, mode, activeProject?.id) || path !== "/chat/" + encodeURIComponent(handoff.thread));
  function closeWork() {
    setNewWorkOpen(false);
    setNewWorkPrefill(undefined);
  }
  useEffect(() => { if (expired) closeWork(); }, [expired]);

  const { enabled: chatEnabled, onChat, launching } = useDestinations(path);
  const onBoard = path === "/";
  useEffect(() => setMoreOpen(false), [path]);
  useEffect(() => closeAllPopovers(), [path]);
  // A card opened from anywhere (CardPanel.tsx) shows in the side panel; moving to another page
  // closes it, as the page's own selection would.
  // Each open is its own request, so asking again for the same run's log (after Back to the card)
  // opens it again instead of matching the last request and doing nothing.
  const [panelCard, setPanelCard] = useState<(CardOpen & { request: number }) | undefined>(undefined);
  const panelRequests = useRef(0);
  const openPanelCard = useCallback((o: CardOpen) => setPanelCard({ ...o, request: ++panelRequests.current }), []);
  useEffect(() => setPanelCard(undefined), [path, mode, activeProject?.id]);
  const openNext = () => {
    if (!nextItem) return;
    setLastOpened(attentionKey(nextItem));
    const { to, id, hash } = nextItem.href;
    if (to === "/packages/$id" && id !== undefined) {
      const runLog = runFromHash(hash);
      openPanelCard(runLog ? { id, runLog } : { id });
    } else void navigate({ to, ...(hash ? { hash } : {}) });
  };
  const openNextRef = useRef(openNext);
  openNextRef.current = openNext;
  const closePanelCard = useCallback(() => setPanelCard(undefined), []);
  // A web page opened from a link (BrowserPanel.tsx) sits over whatever the panel showed; closing it
  // shows that again. It stays open across pages: it is reading, not a selection on one page.
  const [web, setWeb] = useState<{ url: string | undefined; request: number } | undefined>(undefined);
  const webRequests = useRef(0);
  const openWeb = useCallback((url?: string) => setWeb({ url, request: ++webRequests.current }), []);
  const closeWeb = useCallback(() => setWeb(undefined), []);
  // The phone's sticky stage headers sit under the top bar: publish its height.
  const shellRef = useRef<HTMLDivElement>(null);
  // Restart, beside SCRAM while one holds: open the review and restart of the SCRAM the lamp shows (a real
  // trip before any drill, so a drill is never lifted in its place), and take focus there.
  const openScramReview = () => {
    // The widest real hold first (organization, then project), then a drill: the one the lamp describes.
    const toggle = [
      '.scram-banner-item[data-kind="trip"][data-scope="organization"]',
      '.scram-banner-item[data-kind="trip"]',
      '.scram-banner-item[data-kind="drill"]',
    ]
      .map((sel) => shellRef.current?.querySelector<HTMLButtonElement>(`${sel} button[aria-expanded]`))
      .find(Boolean);
    if (!toggle) return;
    if (toggle.getAttribute("aria-expanded") !== "true") toggle.click();
    // Centred, so a sticky top bar (phone) never covers it.
    toggle.scrollIntoView?.({ block: "center" });
    toggle.focus();
  };
  useEffect(() => {
    const shell = shellRef.current;
    const bar = shell?.querySelector<HTMLElement>(".topbar");
    if (!shell || !bar || !phone) return;
    const set = () => shell.style.setProperty("--phone-top-h", `${bar.offsetHeight}px`);
    set();
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(set);
    ro?.observe(bar);
    return () => ro?.disconnect();
  }, [phone]);
  // On a phone, Chat has the whole screen: one top row, the conversation and the composer. Code is one
  // tap away and brings back the bottom bar.
  const phoneChat = phone && onChat && chatEnabled;
  // Keep the Inbox reachable without advertising a cached count after a failed read or stream drop.
  const inboxCountUnavailable = inbox.isError || live.status === "unknown" ||
    (live.droppedAt !== undefined && inbox.dataUpdatedAt <= live.droppedAt);
  // With room for it, Chat keeps its own list of conversations where the Board's places are.
  const chatRail = !phone && onChat && chatEnabled;
  usePhoneViewport(shellRef, phoneChat);
  // A card's terminal on a page of its own belongs to Terminals, not to Packages.
  const placePath = /^\/packages\/[^/]+\/terminal\/?$/.test(path) ? "/terminals" : path;
  const activePlace = onChat && chatEnabled ? CHAT_PLACE : PLACES.find((p) => (p.to === "/" ? placePath === "/" : placePath.startsWith(p.to)));
  const onControlRoom = path === "/control-room" || path.startsWith("/control-room/");
  const moreCollapsed = Boolean(collapsedGroups["More"]);
  const lastWorkPath = useRef<string>("/");
  if (!onControlRoom) lastWorkPath.current = path || "/";
  const toggleControlRoom = useCallback(() => {
    void navigate({ to: onControlRoom ? (lastWorkPath.current as "/") : "/control-room" });
  }, [navigate, onControlRoom]);
  const toggleControlRoomRef = useRef(toggleControlRoom);
  toggleControlRoomRef.current = toggleControlRoom;
  useFirstRunSetup(launching ? "/chat" : path);

  // On a phone the places are one scrolling row: keep the current one in view.
  useEffect(() => {
    document.querySelector(".places .place-link.active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setPalette((open) => !open);
        return;
      }
      const target = e.target as HTMLElement | null;
      const inField =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      // The board's quick add claims `c` first (its listener prevents the default). Its state update can
      // re-render before this listener runs and remove the .bd-add opener, so look at the event too.
      if (e.defaultPrevented) return;
      // Every key below is a single character: none fires when the person turned them off.
      if (!singleKeysOn()) return;
      const hasBoardQuickAdd = document.querySelector(".bd-add, .bd-add-form") !== null;
      const hasOpenOverlay = document.querySelector(OPEN_MODAL) !== null;
      // `?` opens the shortcut list only when nothing modal is open: inside New Work or the palette
      // the list would open behind it. The list closes itself on `?` and Escape from its own handler.
      if (!inField && !hasOpenOverlay && e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (!inField && !hasOpenOverlay && e.key === "`" && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleControlRoomRef.current();
        return;
      }
      if (!inField && !hasOpenOverlay && !phoneRef.current && e.key === "[" && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleRailRef.current();
        return;
      }
      // On the Board, N moves between marked cards (BoardView's own listener, whichever of the two runs first).
      const onBoard = document.querySelector(".bd-board, .bd-list") !== null && !(e.target as HTMLElement | null)?.closest?.(".side-panel") && !hasOpenOverlay;
      // Where the side panel slides over the page it is modal, yet N still moves on from the card it shows.
      const behindModal = [...document.querySelectorAll(OPEN_MODAL)].some((m) => !m.classList.contains("side-panel"));
      if (!inField && !behindModal && !onBoard && e.key.toLowerCase() === "n" && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        openNextRef.current();
        return;
      }
      if (!inField && !hasBoardQuickAdd && !hasOpenOverlay && !newLocked.current && e.key.toLowerCase() === "c" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setNewWorkOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const workspaceOptions = useRef<HTMLDetailsElement>(null);
  usePopover(workspaceOptions);
  const [pendingSignOut, setPendingSignOut] = useState(false);
  const location = useRouterState({ select: (st) => st.location.href });
  // The title and notifications use the badge's Inbox. A single browser question
  // gets a fresh viewer and Inbox check on click, independent of the query cache.
  useAttentionSignals(projectUser, inbox, () => void navigate({ to: "/inbox" }), {
    scope: JSON.stringify([location, mode, activeProject?.id]),
    canNavigate: () => !pendingSignOut && !side.open && !panelCard && !web &&
      !document.querySelector(OPEN_MODAL + ', .bd-add-form, .chat-compose .chat-chips, [contenteditable="true"]') &&
      !document.activeElement?.matches("input, select") &&
      !Array.from(document.querySelectorAll<HTMLTextAreaElement>("textarea")).some((el) => el.value.trim()),
    stopped: scramKind !== "clear" || scramRead.isError,
    read: async () => {
      const [viewer, fresh] = await Promise.all([api.session(), api.inbox()]);
      return viewer.signed_in && viewer.user === projectUser ? fresh : null;
    },
    open: (id) => openPanelCard({ id }),
  });
  async function logout(everywhere = false) {
    setPendingSignOut(true);
    const startedUnder = sessionGeneration();
    try {
      const s = await (everywhere ? api.logoutAll() : api.logout());
      if (!stillCurrent(startedUnder)) {
        void qc.invalidateQueries({ queryKey: ["session"] });
        return;
      }
      clearDrafts();
      await adoptSession(qc, s);
    } catch {
      void qc.invalidateQueries({ queryKey: ["session"] });
    } finally {
      setPendingSignOut(false);
    }
  }

  const rail = (
      <aside className="rail" id="cr-rail" inert={railCollapsed}>
        <div className="brand-row">
          <Link to="/" className="brand">
            <BrandMark />
            <span>Control Rod</span>
          </Link>
        </div>

        <Destinations onChat={onChat} />
        {chatRail ? <ChatRail /> : <>
        <button
          type="button"
          className="places-cta"
          onClick={() => setNewWorkOpen(true)}
          disabled={newLock.locked}
          title={newLock.why}
          aria-keyshortcuts={onBoard ? undefined : "C"}
        >
          <span>+ {modeCopy.newCta}</span>
          {/* On the Board, C adds a card in Ready (QuickAdd), so this button does not claim it there. */}
          {!onBoard && <kbd>C</kbd>}
        </button>

        {nextItem && (
          <button
            type="button"
            className="next-waiting"
            title={`Open the next thing waiting on you: ${nextItem.title}`}
            aria-keyshortcuts={keysOn && !onBoard ? "N" : undefined}
            onClick={openNext}
          >
            <span className="next-waiting-title">Next: {nextItem.title}</span>
            {keysOn && !onBoard && <kbd>N</kbd>}
          </button>
        )}

        <RailProjects projects={modeProjects} active={activeProject} allLabel={modeCopy.label} needsYou={needsYou} onNew={() => setNewProjectOpen(true)} />

        <nav aria-label="Places" className="places nav-scroll">
          <div className="places-group">
            <ul>
              {daily.map((p) => (
                <li key={p.to}>
                  <PlaceLink place={p} badge={COUNTS_NEEDS.has(p.to) ? <InboxBadge needs={needs} failed={inboxFailed} /> : null} />
                </li>
              ))}
            </ul>
          </div>
          <div className="places-group">
            <button type="button" className="places-group-toggle" aria-expanded={!moreCollapsed} onClick={toggleMore}>
              <span>More</span>
              <span aria-hidden="true" className="places-group-chev">
                {moreCollapsed ? "▸" : "▾"}
              </span>
            </button>
            {/* Folded, More still lists the place you are on, so the navigation always shows where you are. */}
            {moreGroups(daily, ["/control-room"]).map(({ group, items }) => {
              const shown = moreCollapsed ? items.filter((p) => p === activePlace) : items;
              if (shown.length === 0) return null;
              return (
                <div key={group} className="places-subgroup">
                  {!moreCollapsed && <div className="places-group-label">{group}</div>}
                  <ul aria-label={moreCollapsed ? undefined : group}>
                    {shown.map((p) => (
                      <li key={p.to}>
                        <PlaceLink place={p} badge={COUNTS_NEEDS.has(p.to) ? <InboxBadge needs={needs} failed={inboxFailed} /> : null} />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </nav>
        </>}

        <div className="rail-foot">
          <div className="user-chip" title={session.user ?? "Signed in"}>
            <span className="rail-avatar" aria-hidden="true">
              {userInitial(session.user)}
            </span>
            <span className="user-chip-name">{session.user ?? "Signed in"}</span>
          </div>
          <button type="button" className="btn small rail-shortcuts" aria-keyshortcuts="?" onClick={() => setHelpOpen(true)}>
            Shortcuts <kbd>?</kbd>
          </button>
          <button type="button" className="btn small" disabled={pendingSignOut} onClick={() => void logout()}>
            Sign out
          </button>
          <button type="button" className="btn small" disabled={pendingSignOut} onClick={() => void logout(true)}>
            Sign out everywhere
          </button>
        </div>
      </aside>
  );

  const workspace = (
      <div className="main">
        {!phoneChat && !chatRail && (
          <div className="update-notices">
            <AgentUpdates />
            <UpdateNotice />
          </div>
        )}
        <header className="topbar">
          {phone && !phoneChat && (
            <div className="phone-top">
              <Link to="/" className="brand phone-brand" aria-label="Control Rod, Board">
                <BrandMark />
              </Link>
              <label className="phone-project">
                <span className="sr-only">Project</span>
                <select
                  value={activeProject?.id ?? ""}
                  onChange={(e) => selectProject(projectUser, e.target.value === "" ? null : e.target.value)}
                >
                  <option value="">All {modeCopy.label}</option>
                  {modeProjects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="places-cta phone-new"
                onClick={() => setNewWorkOpen(true)}
                disabled={newLock.locked}
                title={newLock.why}
              >
                <span aria-hidden="true">+ New</span>
                <span className="sr-only">{modeCopy.newCta}</span>
              </button>
            </div>
          )}
          {phone && <Destinations onChat={onChat} />}
          {!phoneChat && <div className="top-left">
            {!phone && (
              <button
                type="button"
                className="rail-toggle"
                aria-controls="cr-rail"
                aria-expanded={!railCollapsed}
                aria-keyshortcuts={keysOn ? "[" : undefined}
                title={`${railCollapsed ? "Show navigation" : "Hide navigation"}${keysOn ? "  [" : ""}`}
                onClick={toggleRail}
              >
                <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                  <rect x="3" y="4" width="14" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
                  <path d="M8 4v12" stroke="currentColor" strokeWidth="1.5" />
                  {!railCollapsed && <path d="M4.8 7h1.6M4.8 9.5h1.6M4.8 12h1.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />}
                </svg>
                <span className="sr-only">{railCollapsed ? "Show navigation" : "Hide navigation"}</span>
              </button>
            )}
            <span className={`console-live-dot${live.status === "unknown" ? " is-unknown" : ""}`} aria-hidden="true" />
            <span className="crumb">{activePlace?.label ?? "Control Rod"}</span>
            {!chatRail && <details className="workspace-options" ref={workspaceOptions}>
              <summary className="stream-pill" aria-label={`${modeCopy.label} workspace options`}>
                {modeCopy.label}
              </summary>
              <div className="workspace-options-panel">
                <span className="workspace-option-label">Engineering mode</span>
                <div className="seg" role="group" aria-label="Engineering mode">
                  {MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={mode === m.id ? "active" : ""}
                      aria-pressed={mode === m.id}
                      onClick={() => switchModeAndSyncProject(projectUser, m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </details>}
          </div>}

          <div className="top-right">
            {phoneChat && (needs > 0 || inboxCountUnavailable) && (
              <Link to="/inbox" className="btn small phone-waiting">
                {inboxCountUnavailable ? "Inbox" : `${needs} in Inbox`}
              </Link>
            )}
            {live.status === "unknown" && (
              <span className="shell-notlive" role="status">
                Not live
              </span>
            )}
            {!phone && !chatRail && <ControlRoomToggle active={onControlRoom} keysOn={keysOn} onToggle={toggleControlRoom} waiting={inbox.data ? needs : undefined} scrams={scrams} />}
            {!phone && !chatRail && <ActiveRuns />}
            {!phone && (
              <button
                type="button"
                className="btn small palette-trigger"
                onClick={() => setPalette(true)}
                aria-keyshortcuts={isMac() ? "Meta+K" : "Control+K"}
              >
                <span>
                  Search{" "}
                  <span className="sr-only">or run a command </span>
                </span>
                <kbd>{shortcut}</kbd>
              </button>
            )}

            <ScramSwitch
              rods={rods}
              stopping={scramStopping(scrams)}
              failed={scramRead.isError}
              presenting={presenting}
              onRestart={openScramReview}
            />
          </div>
        </header>

        {/* On every screen: a SCRAM locks actions in its scope; a drill locks the same way, since it stops work for real. */}
        <ScramBanner presenting={presenting} />

        {/* The page and the side panel. One tree whether the panel is open or not, so opening it never
            remounts the page (its scroll, filters and drafts stay). */}
        <Group orientation="horizontal" className="work-panes" onLayoutChanged={(_layout, meta) => persistSideSoon(meta.isUserInteraction)}>
          <Panel id="page" className="page-panel" minSize={`${PAGE_MIN_PX}px`}>
            <main id="main" className="content" tabIndex={-1} inert={(side.full && sideDocked) || undefined}>
              {children}
            </main>
            {/* Full width: the panel covers the page, which stays mounted (scroll, filters, drafts) under it. */}
            {side.full && sideDocked && <SidePanelSlot slot={side.slot} full />}
          </Panel>
          {side.open && sideDocked && !side.full && (
            <Separator className="side-sep" aria-label="Side panel width" title="Drag to resize the side panel." />
          )}
          {side.open && sideDocked && !side.full && (
            <Panel
              id="side"
              className="side-pane"
              panelRef={sidePanel}
              defaultSize={`${loadSideWidth(sideUser)}px`}
              minSize={`${SIDE_MIN_PX}px`}
              maxSize={`${SIDE_MAX_PX}px`}
              groupResizeBehavior="preserve-pixel-size"
            >
              <SidePanelSlot slot={side.slot} />
            </Panel>
          )}
        </Group>
        {side.open && !sideDocked && <SidePanelSlot slot={side.slot} overlay wide={side.wide} full={side.full} />}
        {phone && !phoneChat && (
          <PhoneBar
            needs={needs}
            inboxFailed={inboxFailed}
            setupPending={setupPending}
            moreOpen={moreOpen}
            setMoreOpen={setMoreOpen}
            mode={mode}
            projectUser={projectUser}
            user={session.user}
            pendingSignOut={pendingSignOut}
            onSignOut={() => void logout()}
            onSignOutEverywhere={() => void logout(true)}
            onSearch={() => {
              setMoreOpen(false);
              setPalette(true);
            }}
            onNewProject={() => {
              setMoreOpen(false);
              setNewProjectOpen(true);
            }}
          />
        )}
      </div>

  );

  return (
    <ScramLockContext.Provider value={lock}>
    <SidePanelProvider host={side.host}>
    <CardPanelContext.Provider value={openPanelCard}>
    <BrowserPanelContext.Provider value={openWeb}>
    <NewWorkContext.Provider value={openNewWork}>
    <div className="shell" ref={shellRef} data-phone={phone ? "" : undefined} data-chat={phoneChat ? "" : undefined} data-look={look} data-mode={mode} data-scram={scramKind} data-tab-hidden={tabHidden ? "" : undefined}>
      <a className="skip" href="#main">
        Skip to content
      </a>

      {/* One tree on every width: the workspace stays mounted (and keeps unsaved drafts and focus) when
          a window crosses the phone breakpoint; on a phone the rail and its handle are simply absent. */}
      <Group orientation="horizontal" className="shell-panes" elementRef={groupElRef} onLayoutChanged={(_layout, meta) => persistRailSoon(meta.isUserInteraction)}>
        {!phone && (
        <Panel
          id="rail"
          className="rail-panel"
          panelRef={railPanel}
          defaultSize={`${RAIL_DEFAULT_PX}px`}
          minSize={`${RAIL_MIN_PX}px`}
          maxSize={`${RAIL_MAX_PX}px`}
          collapsible
          collapsedSize={0}
          groupResizeBehavior="preserve-pixel-size"
          onResize={onRailResize}
        >
          {rail}
        </Panel>
        )}
        {!phone && (
        <Separator
          className="rail-sep"
          aria-label="Navigation width"
          title={`Drag to resize the navigation. Double-click to reset.${keysOn ? " Press [ to hide or show it." : ""}`}
        />
        )}
        <Panel id="workspace" className="main-panel" minSize="560px">
          {workspace}
        </Panel>
      </Group>

      <CommandPalette chat={chatEnabled} open={palette} next={nextItem} onClose={() => setPalette(false)} />
      {!expired && <NewWorkModal key={handoff ? "handoff" : "board"} open={newWorkOpen} mode={mode}
        prefill={newWorkPrefill} onClose={closeWork}
        onCaptured={() => { if (handoff) void navigate({ to: "/" }); }} />}
      {newProjectOpen && <ProjectModal open={newProjectOpen} defaultMode={mode} onClose={() => setNewProjectOpen(false)} />}
      <ShortcutHelp open={helpOpen} mac={isMac()} onClose={() => setHelpOpen(false)} />
      {panelCard && (
        <BoardReviewDrawer
          key={panelCard.id}
          packageId={panelCard.id}
          mode={mode}
          {...(panelCard.runLog ? { openRunLog: panelCard.runLog, openRunLogRequest: panelCard.request } : {})}
          onClose={closePanelCard}
        />
      )}
      {web && <BrowserPanel url={web.url} request={web.request} onClose={closeWeb} />}
    </div>
    </NewWorkContext.Provider>
    </BrowserPanelContext.Provider>
    </CardPanelContext.Provider>
    </SidePanelProvider>
    </ScramLockContext.Provider>
  );
}
