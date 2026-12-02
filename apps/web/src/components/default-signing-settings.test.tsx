import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import type { Passkeys } from "../lib/decide.js";
import { signingPreset } from "../lib/signing.js";
import { DefaultSigningSettings } from "./DefaultSigningSettings.js";

const keys = (signed: unknown[]): Passkeys => ({
  async get(o) { signed.push(o); return { id: "cred-1", response: { signature: "sig" }, type: "public-key" }; },
  async create() { return {}; },
});
const saved = (preset: "light" | "balanced" | "everything") => ({ preset, steps: signingPreset(preset).steps, version: 2, signed_by: "ben", signed_at: "2026-12-02T00:00:00Z" });

afterEach(() => vi.restoreAllMocks());

describe("the default for what needs your passkey", () => {
  it("says it is not set yet, offers Balanced, and signs the choice once with the passkey", async () => {
    server.use(
      http.get("*/admin", () => HttpResponse.json({ default_signing_policy: null })),
      http.post("*/admin/commands/settings.default-signing-policy/options", () => HttpResponse.json({ subject_digest: { algorithm: "sha256", value: "0".repeat(64) }, options: { challenge: "c" } })),
    );
    const sent: unknown[] = [];
    server.use(http.post("*/admin/commands/settings.default-signing-policy", async ({ request }) => { sent.push(await request.json()); return HttpResponse.json({ version: 1, preset: "balanced" }); }));
    const signed: unknown[] = [];
    const invalidated: unknown[] = [];
    const real = QueryClient.prototype.invalidateQueries;
    vi.spyOn(QueryClient.prototype, "invalidateQueries").mockImplementation(function (this: QueryClient, f?: { queryKey?: unknown }, o?: unknown) { invalidated.push(f?.queryKey); return real.call(this, f as never, o as never); });
    await renderPage(<DefaultSigningSettings passkeys={keys(signed)} />);
    expect(await screen.findByText(/You have not set this yet, so every step on a project without its own settings asks for your passkey/)).toBeTruthy();
    expect((screen.getByRole("radio", { name: /Balanced/ }) as HTMLInputElement).checked).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign and save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(signed).toHaveLength(1);
    expect(sent[0]).toMatchObject({ payload: { preset: "balanced" }, assertion: { id: "cred-1" } });
    // Projects that follow the default are listed again, so what they show is current.
    await waitFor(() => expect(invalidated.some((k) => JSON.stringify(k) === JSON.stringify(["workspace-projects"]))).toBe(true));
  });

  it("shows the current choice, and changing it is signed", async () => {
    server.use(
      http.get("*/admin", () => HttpResponse.json({ default_signing_policy: saved("light") })),
      http.post("*/admin/commands/settings.default-signing-policy/options", () => HttpResponse.json({ subject_digest: { algorithm: "sha256", value: "0".repeat(64) }, options: { challenge: "c" } })),
    );
    const sent: unknown[] = [];
    server.use(http.post("*/admin/commands/settings.default-signing-policy", async ({ request }) => { sent.push(await request.json()); return HttpResponse.json({ version: 3, preset: "everything" }); }));
    await renderPage(<DefaultSigningSettings passkeys={keys([])} />);
    expect(await screen.findByText(/Now: Light, signed by ben/)).toBeTruthy();
    const save = screen.getByRole("button", { name: "Sign and save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: /Everything/ }));
    await user.click(save);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ payload: { preset: "everything" } });
  });
});
