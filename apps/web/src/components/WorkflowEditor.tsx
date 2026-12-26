import "./workflow.css";
import { QueryClientContext } from "@tanstack/react-query";
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "../api/client.js";
import type { CheckIn, SigningSteps, WorkPackage } from "../api/types.js";
import { CHECK_IN_CHOICES, type AgentRow } from "../lib/agents.js";
import { buildCouncilFlow, councilOf, type FlowStep } from "../lib/councilFlow.js";
import { usePasskeySettingFrom } from "../lib/passkeySetting.js";
import { ALL_SIGNED, stepsAsMet } from "../lib/signing.js";
import { spineOf } from "../lib/councilLayout.js";
import { DEFAULT_DRILL_SCENARIO, simulateCouncilDrill, type DrillScenario } from "../lib/drillSimulator.js";
import type { ParsedSkillDraft } from "../lib/skillPorting.js";
import { WORKFLOWS, WORKFLOW_LABEL, type Workflow } from "../lib/workflow.js";
import { workflowApi, type CardWorkflowRunLogEntry, type WorkflowScope } from "../lib/workflowApi.js";
import { describeWorkflowInForce, type WorkflowInForce } from "../lib/workflowInForce.js";
import {
  addImportedRepoLane,
  addSkillToStage,
  addStage,
  addUserModel,
  applyUpstreamCheck,
  assignAgentToSkill,
  assignAgentToStage,
  displayNameForAgent,
  stageAgentRefusal,
  buildPresetSpec,
  createCustomPack,
  forkLane,
  importPackJson,
  moveSkill,
  removeLaneSkill,
  removeSkillFromStage,
  removeStage,
  reorderLaneSkill,
  reorderSkillInStage,
  reorderStage,
  resetLaneToUpstream,
  resolveLaneConflict,
  rollbackLane,
  setContextDepth,
  setLaneUpdatePolicy,
  runAgentConflicts,
  validateWorkflowSpec,
  type ConflictChoice,
  type ContextDepth,
  type WorkflowLaneSpec,
  type WorkflowSpecV1,
} from "../lib/workflowSpec.js";
import { AgentTray } from "./AgentTray.js";
import { AnnunciatorStrip } from "./AnnunciatorStrip.js";
import type { LiveStationBadge } from "./FlowCanvas.js";
import { PfdInspectorDrawer } from "./PfdInspectorDrawer.js";
import { PortSkillsModal } from "./PortSkillsModal.js";
import { CouncilStrip, DecisionMatrix, WorkflowDiagram } from "./WorkflowDiagram.js";
import { WorkflowEditorCanvas } from "./WorkflowEditorCanvas.js";
import { WorkflowSwimLanes } from "./WorkflowSwimLanes.js";

export type EditorView = "editor" | "council" | "matrix";
export type PfdMode = "design" | "live" | "drill";
export type PfdStreamFilter = "full" | "main";

const WAITING_STATIONS = new Set(["approve", "merge", "dispute"]);

type LivePackageLike = WorkPackage & {
  check_blocked?: unknown;
  checker_attempts?: unknown[];
  pre_check?: { outcome?: string };
};

function mapPackagesToLiveStations(packages: readonly LivePackageLike[]): {
  badges: Record<string, LiveStationBadge>;
  totalActive: number;
  waitingCount: number;
  activeCount: number;
} {
  const counts: Record<string, number> = {};
  let totalActive = 0;
  let waitingCount = 0;
  let activeCount = 0;

  for (const pkg of packages) {
    if (pkg.status === "accepted" || pkg.status === "closed") continue;
    let station: "plan" | "approve" | "author" | "check" | "merge" | "dispute";
    if (pkg.status === "draft") {
      station = !pkg.deliverables || pkg.deliverables.length === 0 ? "plan" : "approve";
    } else if (pkg.status === "released" || pkg.status === "in-work") {
      station = "author";
    } else {
      // in-verification
      const failedOut =
        Boolean(pkg.check_blocked) ||
        ((pkg.checker_attempts?.length ?? 0) >= 3 && pkg.pre_check?.outcome !== "pass");
      if (failedOut) {
        station = "dispute";
      } else if (pkg.pre_check?.outcome === "pass") {
        station = "merge";
      } else {
        station = "check";
      }
    }
    counts[station] = (counts[station] ?? 0) + 1;
    totalActive += 1;
    if (WAITING_STATIONS.has(station)) {
      waitingCount += 1;
    } else {
      activeCount += 1;
    }
  }

  const badges: Record<string, LiveStationBadge> = {};
  for (const [station, count] of Object.entries(counts)) {
    const tone = WAITING_STATIONS.has(station) ? "waiting" : "active";
    badges[station] = {
      count,
      tone,
      label: `${count} ${tone === "waiting" ? "waiting" : "active"}`,
    };
  }

  return { badges, totalActive, waitingCount, activeCount };
}

export interface WorkflowEditorProps {
  rows: readonly AgentRow[];
  initialCheckIn: CheckIn;
  packageId?: string;
  projectId?: string;
  projectName?: string;
  signingSteps?: SigningSteps;
  initialSpec?: WorkflowSpecV1;
  onSaveSpec?: (spec: WorkflowSpecV1) => Promise<void>;
}

export function WorkflowEditor({
  rows,
  initialCheckIn,
  packageId,
  projectId,
  projectName,
  signingSteps,
  initialSpec,
  onSaveSpec,
}: WorkflowEditorProps) {
  const [spec, setSpec] = useState<WorkflowSpecV1>(
    () => initialSpec ?? buildPresetSpec("superpowers", "light", initialCheckIn),
  );
  const [historyPast, setHistoryPast] = useState<WorkflowSpecV1[]>([]);
  const [historyFuture, setHistoryFuture] = useState<WorkflowSpecV1[]>([]);
  const [view, setView] = useState<EditorView>("editor");
  // More options is the person's to open and close. Leaving the flow editor opens it, since the view
  // switch lives inside; nothing here ever closes it under the person.
  const [advancedOpen, setAdvancedOpen] = useState(false);
  useEffect(() => {
    if (view !== "editor") setAdvancedOpen(true);
  }, [view]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedPfdStepId, setSelectedPfdStepId] = useState<string | null>(null);
  const [portModalOpen, setPortModalOpen] = useState(false);
  const [pfdMode, setPfdMode] = useState<PfdMode>("design");
  const [pfdStreamFilter, setPfdStreamFilter] = useState<PfdStreamFilter>("full");
  const [livePackages, setLivePackages] = useState<WorkPackage[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveRefreshTick, setLiveRefreshTick] = useState(0);
  const [drillScenario, setDrillScenario] = useState<DrillScenario>(DEFAULT_DRILL_SCENARIO);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [checkingLaneId, setCheckingLaneId] = useState<string | null>(null);
  const [laneStatus, setLaneStatus] = useState<string | null>(null);
  const [cardRuns, setCardRuns] = useState<CardWorkflowRunLogEntry[]>([]);
  const [inForce, setInForce] = useState<WorkflowInForce | null>(null);
  const [baseline, setBaseline] = useState<string | null>(() => (initialSpec ? JSON.stringify(initialSpec) : null));
  const queryClient = useContext(QueryClientContext);
  const drillEnabled = pfdMode === "drill";

  const scopeTarget: WorkflowScope = useMemo(
    () =>
      packageId
        ? { scope: "package", id: packageId }
        : projectId
          ? { scope: "project", id: projectId }
          : { scope: "default", id: "default" },
    [packageId, projectId],
  );

  useEffect(() => {
    if (initialSpec) return;
    let active = true;
    workflowApi
      .getSpec(scopeTarget)
      .then(async (res) => {
        if (!active) return;
        let current = res.spec;
        if (!res.offline) {
          setSpec(current);
          setHistoryPast([]);
          setHistoryFuture([]);
          setBaseline(JSON.stringify(current));
          setInForce(describeWorkflowInForce(res, scopeTarget.scope === "default" ? "default" : "project"));
        }
        if (!res.offline && current.lanes.some((l) => l.enabled && l.updatePolicy === "auto")) {
          const check = await workflowApi.checkLaneUpdates(undefined, scopeTarget, current);
          if (!active) return;
          const changed = (check.results ?? []).filter(
            (r) => r.status === "updated" || r.status === "conflict_paused",
          );
          if (check.spec && changed.length > 0) {
            current = check.spec;
            setSpec(current);
            setLaneStatus(changed.map((c) => `${c.laneId}: ${c.summary}`).join(" · "));
          }
        }
      })
      .catch(() => {
        // Keep local default preset if API is unreachable
      });
    if (packageId) {
      workflowApi
        .getCardWorkflowLog(packageId)
        .then((log) => {
          if (active) setCardRuns(log.runs);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [scopeTarget, packageId, initialSpec]);

  useEffect(() => {
    if (view !== "council" || pfdMode !== "live") return;
    let active = true;
    setLiveLoading(true);
    api
      .packages()
      .then((pkgs) => {
        if (!active) return;
        const scoped = projectId ? pkgs.filter((p) => p.project === projectId) : pkgs;
        setLivePackages(scoped);
      })
      .catch(() => {
        if (active) setLivePackages([]);
      })
      .finally(() => {
        if (active) setLiveLoading(false);
      });
    return () => {
      active = false;
    };
  }, [view, pfdMode, projectId, liveRefreshTick]);

  const council = useMemo(() => councilOf([...rows]), [rows]);
  const passkeys = usePasskeySettingFrom(queryClient);
  const councilFlow = useMemo(
    // In the words of the real setting: while passkeys are off, a passkey step is a press.
    () => buildCouncilFlow([...rows], spec.checkIn, spec.name, stepsAsMet(signingSteps ?? ALL_SIGNED, passkeys)),
    [rows, spec.checkIn, spec.name, signingSteps, passkeys],
  );
  const displayedCouncilFlow = useMemo(() => {
    if (pfdStreamFilter === "full") return councilFlow;
    const spineIds = new Set(spineOf(councilFlow.steps, councilFlow.edges));
    return {
      ...councilFlow,
      steps: councilFlow.steps.filter((s) => spineIds.has(s.id)),
      edges: councilFlow.edges.filter(
        (e) =>
          spineIds.has(e.from) &&
          spineIds.has(e.to) &&
          e.kind !== "send-back" &&
          e.kind !== "fallback" &&
          e.kind !== "no",
      ),
    };
  }, [councilFlow, pfdStreamFilter]);
  const validation = useMemo(() => validateWorkflowSpec(spec, council), [spec, council]);
  const skillNotes = validation.warnings.filter((w) => w.code === "SKILL_NEED_UNMET");
  const warnings = validation.warnings.filter((w) => w.code !== "SKILL_NEED_UNMET");

  const livePlant = useMemo(() => mapPackagesToLiveStations(livePackages), [livePackages]);

  const pfdSkillCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    const planCount = spec.stages
      .filter((s) => s.role === "intake" || s.id === "brainstorm" || s.id === "plan")
      .reduce((n, s) => n + s.skills.length, 0);
    const authorCount = spec.stages
      .filter((s) => s.role === "author" || s.role === "custom")
      .reduce((n, s) => n + s.skills.length, 0);
    const checkCount = spec.stages
      .filter((s) => s.role === "pre-check" || s.isBlindChecker)
      .reduce((n, s) => n + s.skills.length, 0);
    counts.plan = planCount;
    counts.author = authorCount;
    counts.fallback = authorCount;
    counts.check = checkCount;
    counts["fallback-check"] = checkCount;
    return counts;
  }, [spec.stages]);

  const drillTrace = useMemo(
    () => (drillEnabled ? simulateCouncilDrill(councilFlow, drillScenario) : null),
    [drillEnabled, councilFlow, drillScenario],
  );

  const selectedPfdStep: FlowStep | null = useMemo(
    () => (selectedPfdStepId ? displayedCouncilFlow.steps.find((s) => s.id === selectedPfdStepId) ?? null : null),
    [selectedPfdStepId, displayedCouncilFlow.steps],
  );

  const mutateSpec = useCallback((updater: (current: WorkflowSpecV1) => WorkflowSpecV1) => {
    setSaveStatus(null);
    setSaveError(null);
    setSpec((cur) => {
      const next = updater(cur);
      if (next !== cur) {
        setHistoryPast((past) => [...past.slice(-24), cur]);
        setHistoryFuture([]);
      }
      return next;
    });
  }, []);

  // One plain line in the stage an agent was last given to: what changed, or why it could not.
  const [stageNote, setStageNote] = useState<{ stageId: string; text: string; tone: "ok" | "warn" } | null>(null);
  const handleAssignAgentToStage = useCallback(
    (stageId: string, agentId: string | null) => {
      const stage = spec.stages.find((s) => s.id === stageId);
      if (!stage) return;
      const refusal = agentId ? stageAgentRefusal(stage) : null;
      if (refusal) {
        setStageNote({ stageId, text: refusal, tone: "warn" });
        return;
      }
      const next = assignAgentToStage(spec, stageId, agentId);
      const clashes = validateWorkflowSpec(next, council).errors.filter((e) => e.code === "BLIND_CHECKER_SAME_AS_AUTHOR");
      const isChecker = Boolean(stage.isBlindChecker) || stage.role === "pre-check";
      const name = agentId ? displayNameForAgent(agentId) : null;
      if (isChecker && agentId && clashes.some((e) => e.stageId === stageId)) {
        // A blind check needs an agent from a different maker than the author's, so keep the stage as it was.
        setStageNote({ stageId, text: `${name} comes from the same maker as the author, so it can't check the work blind. Pick an agent from another maker.`, tone: "warn" });
        return;
      }
      mutateSpec(() => next);
      // A stage that shares its run with an earlier one takes that one's agent: say so here, not "now runs".
      const unused = runAgentConflicts(next).find((i) => i.stageId === stageId);
      const hadClash = validation.errors.some((e) => e.code === "BLIND_CHECKER_SAME_AS_AUTHOR");
      if (clashes.length > 0 && !hadClash) {
        setStageNote({ stageId, text: `${name ?? "The project's pick"} now runs ${stage.label}. The checker comes from the same maker, so pick a checker from another maker.`, tone: "warn" });
      } else if (agentId && unused) {
        setStageNote({ stageId, text: unused.message, tone: "warn" });
      } else {
        setStageNote({ stageId, text: name ? `${name} now runs ${stage.label}.` : `${stage.label} now follows the project's pick.`, tone: "ok" });
      }
    },
    [spec, council, validation, mutateSpec],
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1]!;
      setSpec((cur) => {
        setHistoryFuture((fut) => [cur, ...fut.slice(0, 24)]);
        return previous;
      });
      return past.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryFuture((fut) => {
      if (fut.length === 0) return fut;
      const next = fut[0]!;
      setSpec((cur) => {
        setHistoryPast((past) => [...past.slice(-24), cur]);
        return next;
      });
      return fut.slice(1);
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo, handleRedo]);

  const handlePresetChange = (preset: Workflow) => {
    mutateSpec((cur) => {
      const next = buildPresetSpec(preset, cur.contextDepth, cur.checkIn);
      return {
        ...next,
        userModels: cur.userModels,
      };
    });
  };

  const handleContextDepth = (depth: ContextDepth) => {
    mutateSpec((cur) => setContextDepth(cur, depth));
  };

  const handleCheckIn = (checkIn: CheckIn) => {
    mutateSpec((cur) => ({ ...cur, checkIn }));
  };

  const handleImportLocalSkills = (opts: {
    packName: string;
    skills: ParsedSkillDraft[];
    attachToStages: boolean;
  }) => {
    mutateSpec((cur) => {
      const packId = `custom-${opts.packName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "pack"}-${Date.now().toString(36).slice(-4)}`;
      const laneEntries = opts.skills.map((s) => ({
        skill: s.skill,
        label: s.label,
        defaultStage: s.defaultStage,
        digest: s.digest,
      }));
      const newLane: WorkflowLaneSpec = {
        id: packId,
        name: opts.packName,
        kind: "custom",
        enabled: true,
        source: {
          type: "custom",
          commit: "local-import",
          digest: laneEntries[0]?.digest ?? "sha256:local-custom",
        },
        forked: true,
        updatePolicy: "freeze",
        nativeSkills: laneEntries,
        skills: laneEntries,
        versions: [],
        pendingConflict: null,
      };

      let next: WorkflowSpecV1 = {
        ...cur,
        lanes: [...cur.lanes, newLane],
      };

      if (opts.attachToStages) {
        for (const s of opts.skills) {
          const targetStage =
            next.stages.find((st) => st.id === s.defaultStage) ??
            next.stages.find((st) => st.role === "author") ??
            next.stages[0];
          if (targetStage && targetStage.role !== "review" && targetStage.role !== "ship") {
            next = addSkillToStage(next, targetStage.id, {
              packId,
              skill: s.skill,
              label: s.label,
            });
          }
        }
      }
      return next;
    });
    setLaneStatus(`Ported ${opts.skills.length} skill${opts.skills.length === 1 ? "" : "s"} into "${opts.packName}".`);
  };

  const handleSave = async () => {
    if (!validation.valid) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (onSaveSpec) {
        await onSaveSpec(spec);
        setBaseline(JSON.stringify(spec));
      } else {
        const res = await workflowApi.saveSpec(spec, scopeTarget);
        if (res.offline) {
          setSaveError("Not saved: Control Rod did not answer, so runs still follow the workflow they did. Is it still running?");
          return;
        }
        setSpec(res.spec);
        setBaseline(JSON.stringify(res.spec));
      }
      setInForce({
        name: spec.name,
        saved: true,
        from: packageId ? "saved for this card" : projectId ? "saved for this project" : "your default, saved for every project",
      });
      void queryClient?.invalidateQueries({ queryKey: ["workflow-in-force"] });
      setSaveStatus(
        `${
          packageId
            ? `Saved workflow for card ${packageId}.`
            : projectName
              ? `Saved workflow for ${projectName}.`
              : "Saved as your default workflow."
        } Every run that starts from now on ${
          packageId ? "on this card" : projectName ? `in ${projectName}` : "in a project without its own workflow"
        } follows it, on new cards and on cards already on the board, except a card with a workflow picked for it.`,
      );
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not save workflow.");
    } finally {
      setSaving(false);
    }
  };

  const handleCheckUpdates = async (laneId: string) => {
    setCheckingLaneId(laneId);
    setLaneStatus(null);
    try {
      const res = await workflowApi.checkLaneUpdates(laneId, scopeTarget, spec);
      if (res.spec) {
        setSpec(res.spec);
        const summary = res.results?.find((r) => r.laneId === laneId)?.summary;
        setLaneStatus(summary ?? `Checked updates for ${laneId}.`);
      } else if (res.upstream) {
        mutateSpec((cur) => applyUpstreamCheck(cur, laneId, res.upstream!));
        setLaneStatus(`Upstream changes retrieved for ${laneId}.`);
      } else {
        setLaneStatus(`${laneId} is up to date.`);
      }
    } catch (err) {
      setLaneStatus(err instanceof Error ? err.message : "Update check failed.");
    } finally {
      setCheckingLaneId(null);
    }
  };

  const handleResolveConflict = async (laneId: string, resolutions: Record<string, ConflictChoice>) => {
    const nextSpec = resolveLaneConflict(spec, laneId, resolutions);
    setSpec(nextSpec);
    try {
      const res = await workflowApi.resolveLaneConflict(laneId, resolutions, scopeTarget, spec);
      if (res.spec) setSpec(res.spec);
      setLaneStatus(`Conflicts resolved for ${laneId}.`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : `Could not persist conflict resolution for ${laneId}.`);
    }
  };

  const handleRollback = async (laneId: string) => {
    const nextSpec = rollbackLane(spec, laneId);
    setSpec(nextSpec);
    try {
      const res = await workflowApi.rollbackLane(laneId, undefined, scopeTarget, spec);
      if (res.spec) setSpec(res.spec);
      setLaneStatus(`Rolled back ${laneId} to previous version.`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : `Could not persist rollback for ${laneId}.`);
    }
  };

  const handleImportRepo = async (repoUrl: string, name?: string) => {
    const res = await workflowApi.importRepoLane(repoUrl, name, scopeTarget);
    mutateSpec((cur) => addImportedRepoLane(cur, res.lane));
    setLaneStatus(`Imported swim lane ${res.lane.name}.`);
  };

  return (
    <div className="wfe">
      <div className="wfe-topbar">
        <div className="wfe-controls-group">
          <div className="wfe-control">
            <label htmlFor="wfe-preset-select" className="wfe-control-label">
              Workflow preset
            </label>
            <select
              id="wfe-preset-select"
              className="wfe-select"
              value={spec.preset === "custom" ? "superpowers" : spec.preset}
              onChange={(e) => handlePresetChange(e.target.value as Workflow)}
            >
              {WORKFLOWS.map((w) => (
                <option key={w} value={w}>
                  {WORKFLOW_LABEL[w]}
                </option>
              ))}
            </select>
          </div>

          <div className="wfe-control">
            <label htmlFor="wfe-checkin-select" className="wfe-control-label">
              Check-ins
            </label>
            <select
              id="wfe-checkin-select"
              className="wfe-select"
              value={spec.checkIn}
              onChange={(e) => handleCheckIn(e.target.value as CheckIn)}
            >
              {CHECK_IN_CHOICES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.today ? c.label : `${c.label} (not built yet)`}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="wfe-topbar-right">
          <div className="wfs-history-group" role="group" aria-label="Undo and redo">
            <button
              type="button"
              className="wfe-icon-btn"
              disabled={historyPast.length === 0}
              onClick={handleUndo}
              aria-label="Undo workflow change"
              title="Undo (⌘Z)"
            >
              ↶
            </button>
            <button
              type="button"
              className="wfe-icon-btn"
              disabled={historyFuture.length === 0}
              onClick={handleRedo}
              aria-label="Redo workflow change"
              title="Redo (⇧⌘Z)"
            >
              ↷
            </button>
          </div>

          <button
            type="button"
            className="wfe-btn wfe-btn-primary"
            disabled={!validation.valid || saving}
            onClick={() => void handleSave()}
          >
            {saving ? "Saving..." : "Save as my workflow"}
          </button>
        </div>
      </div>

      {/* What blocks or weakens a save stays in view, never folded away with the tuning. */}
      <AnnunciatorStrip spec={spec} councilFlow={councilFlow} validation={validation} />

      {/* Everything past the preset and the check-ins is for tuning: closed until asked for. */}
      <details className="wfe-advanced" open={advancedOpen} onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}>
        <summary>More options: context depth, other views, importing skills</summary>
        <div className="wfe-advanced-body">
          <div className="wfe-control">
            <span className="wfe-control-label">Context depth</span>
            <div className="seg" role="group" aria-label="Context depth">
              <button
                type="button"
                className={spec.contextDepth === "light" ? "active" : ""}
                aria-pressed={spec.contextDepth === "light"}
                onClick={() => handleContextDepth("light")}
              >
                Light
              </button>
              <button
                type="button"
                className={spec.contextDepth === "nuclear" ? "active" : ""}
                aria-pressed={spec.contextDepth === "nuclear"}
                onClick={() => handleContextDepth("nuclear")}
              >
                Nuclear
              </button>
            </div>
          </div>

          <button
            type="button"
            className="wfe-btn"
            onClick={() => setPortModalOpen(true)}
          >
            + Port skills
          </button>

          <div className="seg" role="group" aria-label="Workflow view">
            <button
              type="button"
              className={view === "editor" ? "active" : ""}
              aria-pressed={view === "editor"}
              onClick={() => setView("editor")}
            >
              Flow editor
            </button>
            <button
              type="button"
              className={view === "council" ? "active" : ""}
              aria-pressed={view === "council"}
              onClick={() => setView("council")}
            >
              Council flow
            </button>
            <button
              type="button"
              className={view === "matrix" ? "active" : ""}
              aria-pressed={view === "matrix"}
              onClick={() => setView("matrix")}
            >
              Decision matrix
            </button>
          </div>

        </div>
      </details>

      {(() => {
        const unsaved = baseline !== null && JSON.stringify(spec) !== baseline;
        const where = packageId ? "this card" : projectName ?? "this project";
        if (unsaved) {
          return (
            <p className="wfe-in-force" data-state="unsaved">
              <strong>Unsaved changes.</strong> Runs keep following {inForce ? `${inForce.name} (${inForce.from})` : "the workflow in force"} until
              you press Save as my workflow.
            </p>
          );
        }
        if (!inForce) return null;
        if (inForce.saved) {
          return (
            <p className="wfe-in-force" data-state="saved">
              <strong>In force:</strong> {inForce.name}, {inForce.from}. Every run that starts from now on follows it, except on a
              card with a workflow picked for it in New card or on the card.
              {(packageId || projectId) && inForce.from.startsWith("your default") ? ` Save here to give ${where} its own.` : ""}
            </p>
          );
        }
        return (
          <p className="wfe-in-force" data-state="preset">
            <strong>Not saved yet.</strong> Until you save, runs follow the {inForce.name} preset. Press Save as my workflow to make
            what you see here the one they follow.
          </p>
        );
      })()}

      <CouncilStrip flow={councilFlow} />

      {saveStatus && (
        <p className="wfe-banner wfe-banner-ok" role="status">
          {saveStatus}
        </p>
      )}
      {saveError && (
        <p className="wfe-banner wfe-banner-error" role="alert">
          {saveError}
        </p>
      )}

      {validation.errors.length > 0 && (
        <div className="wfe-banner wfe-banner-error" role="alert">
          <strong>Cannot save until resolved:</strong>
          <ul className="wfe-issue-list">
            {validation.errors.map((issue, idx) => (
              <li key={`${issue.code}-${idx}`}>{issue.message}</li>
            ))}
          </ul>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="wfe-banner wfe-banner-warn" role="status">
          {warnings.map((w, idx) => (
            <div key={`${w.code}-${idx}`}>{w.message}</div>
          ))}
        </div>
      )}
      {/* A skill that names a helper a run does not have still runs, so it is a note, not an alarm. */}
      {skillNotes.length > 0 && (
        <details className="wfe-banner">
          <summary>{skillNotes.length === 1 ? "1 skill mentions" : `${skillNotes.length} skills mention`} helpers a run does not have</summary>
          {skillNotes.map((w, idx) => (
            <div key={`${w.code}-${idx}`}>{w.message}</div>
          ))}
        </details>
      )}

      {view === "editor" && (
        <div className="wfe-workspace">
          <AgentTray
            rows={rows}
            userModels={spec.userModels}
            selectedAgentId={selectedAgentId}
            onSelectAgent={setSelectedAgentId}
            onAddUserModel={(name) => mutateSpec((cur) => addUserModel(cur, name))}
          />

          <WorkflowEditorCanvas
            spec={spec}
            council={council}
            validation={validation}
            selectedAgentId={selectedAgentId}
            onAddStage={(stage) => mutateSpec((cur) => addStage(cur, stage))}
            onRemoveStage={(stageId) => mutateSpec((cur) => removeStage(cur, stageId))}
            onReorderStage={(stageId, dir) => mutateSpec((cur) => reorderStage(cur, stageId, dir))}
            onAddSkillToStage={(stageId, skill) => mutateSpec((cur) => addSkillToStage(cur, stageId, skill))}
            onRemoveSkillFromStage={(stageId, blockId) => mutateSpec((cur) => removeSkillFromStage(cur, stageId, blockId))}
            onMoveSkill={(blockId, targetStageId) => mutateSpec((cur) => moveSkill(cur, blockId, targetStageId))}
            onReorderSkillInStage={(stageId, blockId, dir) =>
              mutateSpec((cur) => reorderSkillInStage(cur, stageId, blockId, dir))
            }
            onAssignAgentToSkill={(blockId, agentId) =>
              mutateSpec((cur) => assignAgentToSkill(cur, blockId, agentId, council))
            }
            onAssignAgentToStage={handleAssignAgentToStage}
            stageNote={stageNote}
          />

          <details className="wfe-library">
            <summary>
              Skill library <span className="muted small">{spec.lanes.length} packs to add steps from</span>
            </summary>
          <WorkflowSwimLanes
            spec={spec}
            checkingLaneId={checkingLaneId}
            statusMessage={laneStatus}
            onForkLane={(laneId) => mutateSpec((cur) => forkLane(cur, laneId))}
            onResetLane={(laneId) => mutateSpec((cur) => resetLaneToUpstream(cur, laneId))}
            onSetUpdatePolicy={(laneId, policy) => mutateSpec((cur) => setLaneUpdatePolicy(cur, laneId, policy))}
            onCheckUpdates={(laneId) => void handleCheckUpdates(laneId)}
            onResolveConflict={(laneId, resolutions) => void handleResolveConflict(laneId, resolutions)}
            onRollbackLane={(laneId) => void handleRollback(laneId)}
            onReorderLaneSkill={(laneId, skill, dir) => mutateSpec((cur) => reorderLaneSkill(cur, laneId, skill, dir))}
            onRemoveLaneSkill={(laneId, skill) => mutateSpec((cur) => removeLaneSkill(cur, laneId, skill))}
            onAddLaneSkillToStage={(stageId, skill) => mutateSpec((cur) => addSkillToStage(cur, stageId, skill))}
            onCreateCustomPack={(opts) => {
              const nextSpec = createCustomPack(spec, opts);
              mutateSpec(() => nextSpec);
              const created = nextSpec.lanes[nextSpec.lanes.length - 1];
              if (!onSaveSpec && created) {
                void workflowApi.saveCustomPack(created, scopeTarget).catch(() => {});
              }
              setLaneStatus(`Created custom pack "${opts.name}".`);
            }}
            onImportRepoUrl={handleImportRepo}
            onImportPackJson={(raw) => {
              const nextSpec = importPackJson(spec, raw);
              mutateSpec(() => nextSpec);
              const imported = nextSpec.lanes[nextSpec.lanes.length - 1];
              if (!onSaveSpec && imported) {
                void workflowApi.saveCustomPack(imported, scopeTarget).catch(() => {});
              }
              setLaneStatus("Imported custom pack from JSON.");
            }}
          />
          </details>
        </div>
      )}

      {view === "council" && (
        <div className="wfs-pfd-stage">
          <div className="wfs-drill-bar" role="region" aria-label="Process flow instrument bar">
            <div className="wfs-pfd-toolbar">
              <div className="wfs-pfd-toolbar-left">
                <div className="seg" role="group" aria-label="PFD mode">
                  <button
                    type="button"
                    className={pfdMode === "design" ? "active" : ""}
                    aria-pressed={pfdMode === "design"}
                    onClick={() => setPfdMode("design")}
                  >
                    Design
                  </button>
                  <button
                    type="button"
                    className={pfdMode === "live" ? "active" : ""}
                    aria-pressed={pfdMode === "live"}
                    onClick={() => setPfdMode("live")}
                  >
                    Live
                  </button>
                  <button
                    type="button"
                    className={pfdMode === "drill" ? "active" : ""}
                    aria-pressed={pfdMode === "drill"}
                    aria-label="Simulate drill"
                    onClick={() => setPfdMode("drill")}
                  >
                    Drill
                  </button>
                </div>
                {pfdMode === "design" && (
                  <span className="muted small">
                    Click any station on the Process Flow Diagram to inspect its skills, seat, and compiled brief.
                  </span>
                )}
                {pfdMode === "drill" && (
                  <span className="muted small">
                    DRILL MODE — toggle faults to trace stand-in routing, recycle loops, and passkey gates.
                  </span>
                )}
              </div>

              <div className="wfs-pfd-toolbar-right">
                <div className="seg" role="group" aria-label="Process stream filter">
                  <button
                    type="button"
                    className={pfdStreamFilter === "full" ? "active" : ""}
                    aria-pressed={pfdStreamFilter === "full"}
                    onClick={() => setPfdStreamFilter("full")}
                  >
                    Full PFD
                  </button>
                  <button
                    type="button"
                    className={pfdStreamFilter === "main" ? "active" : ""}
                    aria-pressed={pfdStreamFilter === "main"}
                    onClick={() => setPfdStreamFilter("main")}
                  >
                    Main stream
                  </button>
                </div>
              </div>
            </div>

            {pfdMode === "live" && (
              <div className="wfs-live-readout" role="status">
                <span className={`wfs-live-pill${livePlant.totalActive > 0 ? " is-active" : ""}`}>
                  <span className="wf-live-dot" aria-hidden="true" />
                  LIVE
                </span>
                <span>
                  {liveLoading
                    ? "Live plant: loading active cards…"
                    : livePlant.totalActive === 0
                      ? "Live plant: 0 active cards — all stations idle"
                      : `Live plant: ${livePlant.totalActive} active ${livePlant.totalActive === 1 ? "card" : "cards"} — ${
                          livePlant.waitingCount > 0 && livePlant.activeCount > 0
                            ? `${livePlant.waitingCount} waiting · ${livePlant.activeCount} running`
                            : livePlant.waitingCount > 0
                              ? `${livePlant.waitingCount} waiting`
                              : `${livePlant.activeCount} running`
                        }`}
                </span>
                <button
                  type="button"
                  className="wfe-btn wfs-btn-xs wfs-live-refresh"
                  disabled={liveLoading}
                  onClick={() => setLiveRefreshTick((t) => t + 1)}
                >
                  Refresh
                </button>
              </div>
            )}

            {drillEnabled && (
              <div className="wfs-drill-controls">
                <button
                  type="button"
                  className={`wfe-pill wfs-drill-chip${drillScenario.authorUnavailable ? " is-on" : ""}`}
                  aria-pressed={drillScenario.authorUnavailable}
                  onClick={() =>
                    setDrillScenario((s) => ({ ...s, authorUnavailable: !s.authorUnavailable }))
                  }
                >
                  Author unavailable
                </button>
                <div className="seg" role="group" aria-label="Simulated blind-check failures">
                  {([0, 1, 2, 3] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={drillScenario.checkFailures === n ? "active" : ""}
                      aria-pressed={drillScenario.checkFailures === n}
                      onClick={() => setDrillScenario((s) => ({ ...s, checkFailures: n }))}
                    >
                      {n === 0 ? "Passes 1st try" : n === 3 ? "3× fail (dispute)" : `${n}× send-back`}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={`wfe-pill wfs-drill-chip${drillScenario.touchesTrustSurface ? " is-on" : ""}`}
                  aria-pressed={drillScenario.touchesTrustSurface}
                  onClick={() =>
                    setDrillScenario((s) => ({ ...s, touchesTrustSurface: !s.touchesTrustSurface }))
                  }
                >
                  Touches CODEOWNERS
                </button>
              </div>
            )}
            {drillTrace && (
              <div className="wfs-drill-readout" role="status">
                <span className="wfs-drill-badge">DRILL</span>
                <span>{drillTrace.summary}</span>
                {drillTrace.stopsTriggered.length > 0 && (
                  <span className="wfs-drill-stops">
                    Stops ({drillTrace.stopsTriggered.length}): {drillTrace.stopsTriggered.join(" → ")}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className={`wfs-pfd-layout${selectedPfdStep ? " has-inspector" : ""}`}>
            <div className="wfs-pfd-main">
              <WorkflowDiagram
                flow={displayedCouncilFlow}
                initialView="flow"
                embedded
                selectedStepId={selectedPfdStepId}
                onSelectStep={(step) => setSelectedPfdStepId((cur) => (cur === step.id ? null : step.id))}
                skillCounts={pfdSkillCounts}
                drillTrace={drillTrace}
                {...(pfdMode === "live" ? { liveBadges: livePlant.badges } : {})}
              />
            </div>

            {selectedPfdStep && (
              <PfdInspectorDrawer
                step={selectedPfdStep}
                spec={spec}
                council={council}
                validation={validation}
                onClose={() => setSelectedPfdStepId(null)}
                onAssignAgentToSkill={(blockId, agentId) =>
                  mutateSpec((cur) => assignAgentToSkill(cur, blockId, agentId, council))
                }
                onAddSkillToStage={(stageId, skill) => mutateSpec((cur) => addSkillToStage(cur, stageId, skill))}
                onRemoveSkillFromStage={(stageId, blockId) =>
                  mutateSpec((cur) => removeSkillFromStage(cur, stageId, blockId))
                }
                onOpenPortSkills={() => setPortModalOpen(true)}
              />
            )}
          </div>
        </div>
      )}

      {view === "matrix" && <DecisionMatrix flow={councilFlow} />}

      {portModalOpen && (
        <PortSkillsModal
          stages={spec.stages}
          onClose={() => setPortModalOpen(false)}
          onImportRepoUrl={handleImportRepo}
          onImportLocalSkills={handleImportLocalSkills}
        />
      )}

      {packageId && (
        <section className="wfe-lanes" aria-label="Recorded card skill versions">
          <div className="wfe-lanes-head">
            <div>
              <h2 className="wfe-lanes-title">Card run log</h2>
              <p className="wfe-tray-hint">
                Every run on card {packageId} records the exact skill versions, commits, and digests used.
              </p>
            </div>
          </div>
          {cardRuns.length === 0 ? (
            <p className="muted small">No runs recorded for this card yet.</p>
          ) : (
            <ul className="wfe-diff-list">
              {cardRuns.map((entry) => (
                <li key={entry.eventId} className="wfe-lane">
                  <div className="wfe-lane-meta">
                    <strong>{entry.role ?? "run"}</strong>
                    <span>{entry.workflow ?? "workflow"}</span>
                    {entry.spec_version && <span className="mono">spec v{entry.spec_version}</span>}
                    <span>{entry.at}</span>
                    {entry.nuclear_lane_modified?.modified && (
                      <span className="wfe-pill wfe-pill-amber">Nuclear lane modified</span>
                    )}
                  </div>
                  {entry.skill_versions && entry.skill_versions.length > 0 && (
                    <div className="wfe-lane-meta">
                      {entry.skill_versions.map((sv, i) => (
                        <span key={`${sv.lane}-${sv.skill}-${i}`} className="wfe-pill">
                          {sv.lane}:{sv.skill} @ {sv.commit.slice(0, 7)}
                          {sv.agent ? ` (${sv.agent})` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
