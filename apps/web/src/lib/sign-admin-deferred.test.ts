import { describe, expect, it, vi } from "vitest";
import { ApiError, type Api } from "../api/client.js";
import { signAdmin } from "./decide.js";

/** Passkeys deferred: the session says "off", so an administrative command goes as a press first. */
const client = (unsigned: () => Promise<unknown>) =>
  ({
    session: vi.fn(async () => ({ registered: true, signed_in: true, passkeys: "off" })),
    adminUnsigned: vi.fn(unsigned),
    adminCommandOptions: vi.fn(async () => ({ subject_digest: { algorithm: "sha256", value: "a".repeat(64) }, options: { challenge: "c" } })),
    adminCommand: vi.fn(async () => ({ signed: true })),
  }) as unknown as Api & Record<string, ReturnType<typeof vi.fn>>;
const passkeys = { get: vi.fn(async () => ({ id: "cred" })), create: vi.fn() };

describe("signAdmin while passkeys are deferred", () => {
  it("sends a press and asks for no passkey", async () => {
    const c = client(async () => ({ pressed: true }));
    expect(await signAdmin("project.update", { project_id: "p" }, passkeys, c)).toEqual({ pressed: true });
    expect(c.adminCommandOptions).not.toHaveBeenCalled();
    expect(passkeys.get).not.toHaveBeenCalled();
  });

  it("signs a command the server still keeps signed, once it says signature-required", async () => {
    const c = client(async () => { throw new ApiError(403, "signature-required", "Choosing what needs your passkey is itself signed with your passkey"); });
    expect(await signAdmin("settings.default-signing-policy", { preset: "balanced" }, passkeys, c)).toEqual({ signed: true });
    expect(passkeys.get).toHaveBeenCalledOnce();
    expect(c.adminCommand).toHaveBeenCalledWith("settings.default-signing-policy", { preset: "balanced" }, { id: "cred" });
  });

  it("shows any other refusal as it is", async () => {
    const c = client(async () => { throw new ApiError(409, "member-not-active", "This member is suspended"); });
    await expect(signAdmin("member.invite", { member_id: "m" }, passkeys, c)).rejects.toThrow("This member is suspended");
  });
});
