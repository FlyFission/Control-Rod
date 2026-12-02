import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { explain } from "../api/client.js";
import { type Passkeys, browserPasskeys, signAdmin } from "../lib/decide.js";
import { presetLabel, useDefaultSigning } from "../lib/defaultSigning.js";
import { DEFAULT_SIGNING_PRESET, SIGNING_PRESETS, type SigningPreset } from "../lib/signing.js";

/**
 * "What needs your passkey", once for every project: the owner's signed default. A project with no
 * settings of its own follows it. Nuclear-grade projects sign every step whatever it says. Saving is
 * the one place this is chosen for all projects, so it is signed with the passkey, once.
 */
export function DefaultSigningSettings({ passkeys = browserPasskeys }: { passkeys?: Passkeys }) {
  const qc = useQueryClient();
  const { known, policy } = useDefaultSigning();
  const savedPreset = policy && policy.preset !== "custom" ? policy.preset : null;
  const [chosen, setChosen] = useState<SigningPreset | null>(null);
  const picked: SigningPreset = chosen ?? savedPreset ?? DEFAULT_SIGNING_PRESET;
  const [done, setDone] = useState<string | null>(null);
  const unchanged = policy !== null && picked === savedPreset;

  const save = useMutation({
    mutationFn: () => signAdmin("settings.default-signing-policy", { preset: picked }, passkeys),
    onSuccess: () => {
      setDone("Saved. Projects without settings of their own follow this now.");
      setChosen(null);
      void qc.invalidateQueries({ queryKey: ["admin"] });
      void qc.invalidateQueries({ queryKey: ["workspace-projects"] });
      for (const key of ["actions", "packages", "office", "inbox"]) void qc.invalidateQueries({ queryKey: [key] });
    },
  });

  return (
    <div className="signing-settings" id="default-signing">
      <h3>For every project</h3>
      {known && !policy && (
        <p className="small" role="status">
          You have not set this yet, so every step on a project without its own settings asks for your passkey. Choose one and sign it once.
        </p>
      )}
      {policy && (
        <p className="muted small">
          Now: {presetLabel(policy.preset)}, signed by {policy.signed_by}. Nuclear-grade projects always sign every step.
        </p>
      )}
      <div className="checkin-choices" role="radiogroup" aria-label="What needs your passkey, for every project">
        {SIGNING_PRESETS.map((p) => (
          <label key={p.id} className={`checkin-choice${picked === p.id ? " chosen" : ""}`}>
            <input
              type="radio"
              name="signing-default"
              value={p.id}
              checked={picked === p.id}
              disabled={save.isPending}
              onChange={() => {
                setDone(null);
                setChosen(p.id);
              }}
            />
            <span>
              <strong>{p.label}</strong>
              {p.id === DEFAULT_SIGNING_PRESET && <span className="tag">Recommended</span>}
              {savedPreset === p.id && <span className="tag">Current</span>}
              <span className="muted small block">{p.detail}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="row">
        <button type="button" className="btn primary" disabled={save.isPending || unchanged} onClick={() => save.mutate()}>
          {save.isPending ? "Waiting for your passkey" : "Sign and save"}
        </button>
      </div>
      {done && (
        <p className="small" role="status">
          {done}
        </p>
      )}
      {save.isError && (
        <p className="error" role="alert">
          {explain(save.error, "The settings were not saved.")}
        </p>
      )}
    </div>
  );
}
