import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { explain } from "../api/client.js";
import type { CheckIn, Writing } from "../api/types.js";
import { InstrumentFrame } from "../design/instruments/InstrumentFrame.js";
import { AgentList } from "../components/AgentList.js";
import { RepoFolders } from "../features/admin/RepoFolders.js";
import { DefaultSigningSettings } from "../components/DefaultSigningSettings.js";
import { SigningSettings } from "../components/SigningSettings.js";
import { ProjectModal } from "../components/ProjectModal.js";
import { useMode } from "../lib/mode.js";
import { PracticeStart } from "../components/PracticeStart.js";
import { useActiveProject, useProjects } from "../lib/projects.js";
import { ControlRodVersion } from "../components/UpdateNotice.js";
import { WorkflowDiagram } from "../components/WorkflowDiagram.js";
import { CHECK_IN_CHOICES, CHECK_IN_LATER, WRITING_CHOICES, readBack, seatable } from "../lib/agents.js";
import { buildCouncilFlow } from "../lib/councilFlow.js";
import { SETUP_SKIPPED_KEY } from "../lib/firstRun.js";
import { ALL_SIGNED, DEFAULT_SIGNING_PRESET, projectSteps, signingPreset, stepsAsMet } from "../lib/signing.js";
import { usePasskeySetting } from "../lib/passkeySetting.js";
import { writeSession } from "../lib/storage.js";
import { setupRequest, useAgents } from "../lib/useAgents.js";
import { LocalModelGuide } from "./LocalModelGuide.js";
import "./screens.css";

/**
 * First-run setup (docs/patterns/onboarding.md): state what was found, let the person confirm, bench
 * or add agents, ask one question, then read the result back. Nothing is saved until "Looks right".
 */
export function Setup() {
  const navigate = useNavigate();
  const agents = useAgents();
  // Only the switches the person flipped on this page. Saving sends just these, so a switch made
  // elsewhere since this page loaded is kept, not overwritten by a stale copy.
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const [checkIn, setCheckIn] = useState<CheckIn | null>(null);
  const [writing, setWriting] = useState<Writing | null>(null);
  const top = useRef<HTMLHeadingElement>(null);
  const active = useActiveProject();
  const projects = useProjects();
  const signingProject = active ?? projects[0] ?? null;
  const mode = useMode();
  const passkeys = usePasskeySetting();
  const [projectOpen, setProjectOpen] = useState(false);

  // Only check-in points that are built are offered (WEB-14). A saved choice that is not built yet
  // reads as the built one, and Looks right saves that, so the page never claims what does not happen.
  const savedCheckIn = agents.setup?.check_in;
  const savedBuilt = CHECK_IN_CHOICES.some((c) => c.id === savedCheckIn && c.today);
  const chosenCheckIn: CheckIn = checkIn ?? (savedBuilt ? savedCheckIn! : "start-and-merge");
  const rows = agents.rows.map((r) => (seatable(r) ? { ...r, seated: changed[r.info.id] ?? r.seated } : r));
  const found = rows.filter((r) => r.installed).length;
  const choice = CHECK_IN_CHOICES.find((c) => c.id === chosenCheckIn)!;
  const chosenWriting: Writing = writing ?? agents.setup?.writing ?? "focus";
  const writingChoice = WRITING_CHOICES.find((c) => c.id === chosenWriting)!;

  const confirm = () =>
    agents.save.mutate(setupRequest(changed, checkIn ?? (savedCheckIn && !savedBuilt ? chosenCheckIn : null), writing), {
      onSuccess: () => void navigate({ to: "/" }),
    });

  return (
    <div className="place setup">
      <header className="place-head">
        <h1 ref={top} tabIndex={-1}>
          {agents.setup?.confirmed ? "Setup" : "Welcome. Let's set up Control Rod."}
        </h1>
        <p className="muted">Which agents sit at the table, when we check with you, how they write to you, and what needs your passkey. You can change these any time.</p>
      </header>

      <LocalModelGuide />

      <section className="panel" aria-labelledby="setup-practice-title">
        <h2 id="setup-practice-title">New here? Try a practice run</h2>
        <p className="muted small">
          See the whole loop in a few minutes, with no agent account. Control Rod makes a practice project with a tiny sample program and one card.
          A fixed script built into Control Rod plans it, does the work and checks it.{" "}
          {passkeys === "off"
            ? "You press Release on the plan and Accept on the work, as you would for real work."
            : "You release the plan and accept the work with your passkey, as you would for real work."} No model runs, nothing leaves this computer, and none of your repositories is touched.
        </p>
        <PracticeStart />
      </section>

      <section className="seat-panel" aria-labelledby="setup-agents-title">
        <div className="panel-head">
          <h2 id="setup-agents-title">1. Agents on this computer</h2>
          <span className="found-count mono" role="status">
            {agents.loading ? "Looking" : `${found} found, ${rows.filter((r) => r.state === "ready").length} ready`}
          </span>
          <button type="button" className="btn small" onClick={agents.refetch}>
            Check again
          </button>
        </div>
        <p className="muted small">Here's what we found. Only an agent installed on this computer sits at the table. Leave one there, bench it, or fix what's missing.</p>
        {agents.loading && <p className="muted">Looking for agents</p>}
        {agents.error && (
          <p role="alert" className="error">
            The agent checks could not be loaded. Is Control Rod still running?
          </p>
        )}
        {!agents.loading && (
          <InstrumentFrame label="Council table">
            <AgentList lightUp rows={rows} busy={agents.save.isPending} onToggle={(id, seated) => setChanged({ ...changed, [id]: seated })} />
          </InstrumentFrame>
        )}
      </section>

      <section className="panel" aria-labelledby="setup-checkin-title">
        <h2 id="setup-checkin-title">2. When should we check with you?</h2>
        <div className="checkin-choices" role="radiogroup" aria-labelledby="setup-checkin-title">
          {CHECK_IN_CHOICES.filter((c) => c.today).map((c) => (
            <label key={c.id} className={`checkin-choice${c.id === chosenCheckIn ? " chosen" : ""}`}>
              <input type="radio" name="check-in" value={c.id} checked={c.id === chosenCheckIn} disabled={agents.save.isPending} onChange={() => setCheckIn(c.id)} />
              <span>
                <strong>{c.label}</strong>
                <span className="muted small block">{c.detail}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="muted small">{CHECK_IN_LATER}</p>
      </section>

      <section className="panel" aria-labelledby="setup-writing-title">
        <h2 id="setup-writing-title">3. How should agents write to you?</h2>
        <div className="checkin-choices" role="radiogroup" aria-labelledby="setup-writing-title">
          {WRITING_CHOICES.map((c) => (
            <label key={c.id} className={`checkin-choice${c.id === chosenWriting ? " chosen" : ""}`}>
              <input type="radio" name="writing" value={c.id} checked={c.id === chosenWriting} disabled={agents.save.isPending} onChange={() => setWriting(c.id)} />
              <span>
                <strong>{c.label}</strong>
                {c.id === "focus" && <span className="tag">Recommended</span>}
                <span className="muted small block">{c.detail}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="panel" id="repo-folders" aria-label="Repo folders">
        <RepoFolders />
      </section>

      <section className="panel" id="signing" aria-labelledby="setup-signing-title">
        <h2 id="setup-signing-title">4. What needs your passkey</h2>
        <DefaultSigningSettings />
        {signingProject && <h3>Only on {signingProject.name}</h3>}
        {signingProject ? (
          <SigningSettings key={`${signingProject.id}:${signingProject.signing?.version ?? 0}`} project={signingProject} />
        ) : (
          <>
            <p className="muted small">
              Create a project first. New projects start at {signingPreset(DEFAULT_SIGNING_PRESET).label}. {signingPreset(DEFAULT_SIGNING_PRESET).detail}
            </p>
            <button type="button" className="btn small" onClick={() => setProjectOpen(true)}>
              New project
            </button>
            {projectOpen && <ProjectModal open={projectOpen} defaultMode={mode} onClose={() => setProjectOpen(false)} />}
          </>
        )}
      </section>

      <section className="panel readback" aria-labelledby="setup-readback-title" aria-live="polite">
        <h2 id="setup-readback-title">Here's what you're setting up</h2>
        <p>{readBack(rows)}</p>
        <p>
          Check-in preference: {choice.label.toLowerCase()}.
          {!choice.today && " What actually stops a card for you is set under What needs your passkey."}
        </p>
        <p>Agents write to you: {writingChoice.label}.</p>
        {!agents.loading && <WorkflowDiagram flow={buildCouncilFlow(rows, chosenCheckIn, undefined, stepsAsMet(signingProject ? projectSteps(signingProject) : ALL_SIGNED, passkeys))} />}
        {agents.save.error && (
          <p role="alert" className="error">
            {explain(agents.save.error, "Could not save setup.")}
          </p>
        )}
        <div className="row setup-actions">
          <button type="button" className="btn primary" disabled={agents.loading || agents.error || agents.save.isPending} onClick={confirm}>
            Looks right
          </button>
          <button type="button" className="btn" onClick={() => top.current?.focus()}>
            Change
          </button>
          {!agents.setup?.confirmed && (
            <button
              type="button"
              className="btn link"
              onClick={() => {
                writeSession(SETUP_SKIPPED_KEY, "1");
                void navigate({ to: "/" });
              }}
            >
              Skip for now
            </button>
          )}
        </div>
      </section>
      <ControlRodVersion />
    </div>
  );
}
