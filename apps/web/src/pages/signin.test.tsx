import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import type { Passkeys } from "../lib/decide.js";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import { SignIn } from "./SignIn.js";
import { adoptSession } from "../lib/session.js";
import { forgetInvitation } from "../lib/invitation.js";
import { forgetSetupLink, heldSetupLink } from "../lib/setup-code.js";

/**
 * A sign-in page drawn from an out-of-date session (a second tab, or a page restored with Back)
 * must not show a refusal meant for adding a passkey to someone else's account.
 */
const passkeys: Passkeys = { get: async () => ({ signed: true }), create: async () => ({ created: true }) };
const firstRun = { registered: false, signed_in: false } as never;

/** A stand-in for Root in router.tsx (not Root itself): the session query decides between the sign-in page and the app. */
function Gate() {
  const s = useQuery({ queryKey: ["session"], queryFn: api.session });
  if (s.data === undefined) return null;
  return s.data.signed_in ? <p>The app</p> : <SignIn session={s.data} passkeys={passkeys} />;
}

describe("a sign-in page drawn from an out-of-date session", () => {
  it("takes a browser that is already signed in to its session instead of refusing", async () => {
    server.use(
      http.post("*/auth/register/options", () =>
        HttpResponse.json({ code: "own-account-only", message: "You can add a passkey only to your own account; an administrator invites new people" }, { status: 403 })),
      http.get("*/auth/session", () => HttpResponse.json({ registered: true, signed_in: true, user: "ben" })),
    );
    const user = userEvent.setup();
    const { qc } = await renderPage(<SignIn session={firstRun} passkeys={passkeys} />);
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(qc.getQueryData(["session"])).toMatchObject({ signed_in: true, user: "ben" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not name a passkey to sign in with when passkeys are off", async () => {
    server.use(
      http.post("*/auth/register/options", () => HttpResponse.json({ code: "forbidden", message: "A passkey exists; sign in to add another, or use an invitation" }, { status: 403 })),
      http.get("*/auth/session", () => HttpResponse.json({ registered: true, signed_in: false, passkeys: "off" })),
    );
    const user = userEvent.setup();
    await renderPage(<SignIn session={firstRun} passkeys={passkeys} />);
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This machine is already set up. Run controlrod open in a terminal to sign in."));
  });

  it("asks a browser that is not signed in to sign in once the machine is already set up", async () => {
    server.use(
      http.post("*/auth/register/options", () =>
        HttpResponse.json({ code: "forbidden", message: "A passkey exists; sign in to add another, or use an invitation" }, { status: 403 })),
      http.get("*/auth/session", () => HttpResponse.json({ registered: true, signed_in: false })),
    );
    const user = userEvent.setup();
    const { qc } = await renderPage(<SignIn session={firstRun} passkeys={passkeys} />);
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This machine is already set up. Sign in with your passkey."));
    expect(qc.getQueryData(["session"])).toMatchObject({ registered: true, signed_in: false });
  });

  it("still shows a refusal that has nothing to do with a stale page", async () => {
    server.use(
      http.post("*/auth/register/options", () =>
        HttpResponse.json({ code: "registration-refused", message: "This authenticator is not allowed" }, { status: 403 })),
    );
    const user = userEvent.setup();
    await renderPage(<SignIn session={firstRun} passkeys={passkeys} />);
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This authenticator is not allowed"));
  });

  it("switches the real gate from a stale setup page to the app, dropping what the stale page loaded", async () => {
    let calls = 0;
    server.use(
      http.get("*/auth/session", () => HttpResponse.json(calls++ === 0 ? { registered: false, signed_in: false } : { registered: true, signed_in: true, user: "ben" })),
      http.post("*/auth/register/options", () =>
        HttpResponse.json({ code: "own-account-only", message: "You can add a passkey only to your own account" }, { status: 403 })),
    );
    const user = userEvent.setup();
    const { qc } = await renderPage(<Gate />);
    await screen.findByRole("heading", { name: "Set up Control Rod" });
    qc.setQueryData(["stale"], "loaded by the stale page");
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("The app");
    expect(qc.getQueryData(["stale"])).toBeUndefined();
  });

  it("recovers when adding a passkey asks for a step-up the stale page never offered", async () => {
    server.use(
      http.post("*/auth/register/options", () =>
        HttpResponse.json({ code: "step-up-required", message: "Sign with a passkey you already hold to add another" }, { status: 403 })),
      http.get("*/auth/session", () => HttpResponse.json({ registered: true, signed_in: false })),
    );
    const user = userEvent.setup();
    await renderPage(<SignIn session={firstRun} passkeys={passkeys} />);
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This machine is already set up. Sign in with your passkey."));
  });

  it("sends a sign-in page whose machine was reset back to setup", async () => {
    server.use(
      http.post("*/auth/login/options", () => HttpResponse.json({ code: "not-registered", message: "Register a passkey first" }, { status: 409 })),
      http.get("*/auth/session", () => HttpResponse.json({ registered: false, signed_in: false })),
    );
    const user = userEvent.setup();
    const { qc } = await renderPage(<SignIn session={{ registered: true, signed_in: false } as never} passkeys={passkeys} />);
    await user.click(screen.getByRole("button", { name: "Sign in with passkey" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Set up this machine to continue."));
    expect(qc.getQueryData(["session"])).toMatchObject({ registered: false });
  });

  it("redraws the app after a first registration ", async () => {
    let done = false;
    server.use(
      http.get("*/auth/session", () => HttpResponse.json(done ? { registered: true, signed_in: true, user: "ben" } : { registered: false, signed_in: false })),
      http.post("*/auth/register/options", () => HttpResponse.json({ options: { challenge: "c" } })),
      http.post("*/auth/register/verify", () => { done = true; return HttpResponse.json({ registered: true, signed_in: true, user: "ben" }); }),
    );
    const user = userEvent.setup();
    await renderPage(<Gate />);
    await screen.findByRole("heading", { name: "Set up Control Rod" });
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("The app");
  });

  it("discards a recovery read that finishes after a newer session was adopted", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let started!: () => void;
    const readStarted = new Promise<void>((r) => { started = r; });
    server.use(
      http.post("*/auth/register/options", () =>
        HttpResponse.json({ code: "own-account-only", message: "You can add a passkey only to your own account" }, { status: 403 })),
      http.get("*/auth/session", async () => {
        started();
        await gate;
        return HttpResponse.json({ registered: true, signed_in: true, user: "ben" });
      }),
    );
    const user = userEvent.setup();
    const { qc } = await renderPage(<SignIn session={firstRun} passkeys={passkeys} />);
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await readStarted;
    await act(() => adoptSession(qc, { registered: true, signed_in: true, user: "dora" } as never));
    release();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" }).hasAttribute("disabled")).toBe(false));
    expect(qc.getQueryData(["session"])).toMatchObject({ user: "dora" });
  });
});

describe("the four sign-in states", () => {
  const stateOf = (c: HTMLElement) => c.querySelector(".signin-card")!;

  it("draws the night plant behind every state as dimmed raster art, hidden from assistive tech", async () => {
    const { container } = await renderPage(<SignIn session={firstRun} passkeys={passkeys} />);
    const art = container.querySelector(".signin-backdrop")!;
    expect(art.tagName).toBe("IMG");
    expect(art.getAttribute("src")).toBe("/plant/base-1440.webp");
    expect(art.getAttribute("aria-hidden")).toBe("true");
    expect(art.getAttribute("alt")).toBe("");
    expect(container.querySelector(".signin-veil")).not.toBeNull();
    expect(container.querySelector(".signin-backdrop svg, .signin-backdrop path")).toBeNull();
  });

  it("tells register, sign in, accept an invitation and error apart", async () => {
    const register = await renderPage(<SignIn session={firstRun} passkeys={passkeys} />);
    expect(stateOf(register.container).getAttribute("data-mode")).toBe("register");
    expect(stateOf(register.container).getAttribute("data-state")).toBe("ready");
    register.unmount();

    const signIn = await renderPage(<SignIn session={{ registered: true, signed_in: false } as never} passkeys={passkeys} />);
    expect(stateOf(signIn.container).getAttribute("data-mode")).toBe("sign-in");
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy();
    signIn.unmount();

    window.location.hash = "#invitation=inv-token";
    try {
      const invited = await renderPage(<SignIn session={firstRun} passkeys={passkeys} />);
      expect(stateOf(invited.container).getAttribute("data-mode")).toBe("invitation");
      expect(screen.getByRole("heading", { name: "Accept your invitation" })).toBeTruthy();
      invited.unmount();
    } finally {
      forgetInvitation();
    }
  });

  it("turns the panel to the error state with the message, keeping the alert's text exact", async () => {
    server.use(http.post("*/auth/login/options", () => HttpResponse.json({ code: "x", message: "No passkey on this device" }, { status: 400 })));
    const user = userEvent.setup();
    const { container } = await renderPage(<SignIn session={{ registered: true, signed_in: false } as never} passkeys={passkeys} />);
    await user.click(screen.getByRole("button", { name: "Sign in with passkey" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("No passkey on this device"));
    expect(stateOf(container).getAttribute("data-state")).toBe("error");
    expect(stateOf(container).getAttribute("data-mode")).toBe("sign-in");
  });
});

const needsCode = { registered: false, signed_in: false, setup_code_required: true } as never;
const CODE = "AB12-CD34-EF56-7890";

describe("the first passkey on a machine that asks for a setup code", () => {
  it("asks for the code Control Rod printed and sends it with the registration", async () => {
    let sent: unknown;
    server.use(
      http.post("*/auth/register/options", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ code: "setup-code", message: "That setup code doesn't match" }, { status: 403 });
      }),
    );
    const user = userEvent.setup();
    await renderPage(<SignIn session={needsCode} passkeys={passkeys} />);
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    const register = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    expect(register.disabled).toBe(true);
    const field = screen.getByRole("textbox", { name: "Setup code" }) as HTMLInputElement;
    expect(field.placeholder).toBe("XXXX-XXXX-XXXX-XXXX");
    expect(field.getAttribute("autocapitalize")).toBe("characters");
    expect(field.getAttribute("inputmode")).toBe("text");
    await user.type(field, CODE);
    expect(register.disabled).toBe(false);
    await user.click(register);
    await waitFor(() => expect(sent).toEqual({ name: "Ben", setup_code: CODE }));
  });

  it("says in plain words what the code is and where to find it", async () => {
    await renderPage(<SignIn session={needsCode} passkeys={passkeys} />);
    expect(screen.getByRole("textbox", { name: "Setup code" }).getAttribute("aria-describedby")).toBe("setup-code-help");
    const help = document.getElementById("setup-code-help")!;
    expect(help.textContent).toContain("It is not a password you choose.");
    expect(help.querySelector("code")!.textContent).toBe("setup-code");
    expect(help.textContent).not.toContain("~/.controlrod");
    expect(screen.getByText("FIRST-TIME SETUP")).toBeTruthy();
    expect(screen.queryByText(/PASSKEY AUTH/)).toBeNull();
    expect(screen.getByText("Next: your computer asks for your security key, phone or screen lock to create your passkey.")).toBeTruthy();
  });

  it("puts focus on the first empty field", async () => {
    await renderPage(<SignIn session={needsCode} passkeys={passkeys} />);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Your name" }));
  });

  it("does not ask for a code when the server needs none", async () => {
    await renderPage(<SignIn session={firstRun} passkeys={passkeys} />);
    expect(screen.queryByRole("textbox", { name: "Setup code" })).toBeNull();
  });

  it("checks the shape in the browser and sends nothing when it is wrong", async () => {
    let calls = 0;
    server.use(http.post("*/auth/register/options", () => { calls++; return HttpResponse.json({ options: { challenge: "c" } }); }));
    const user = userEvent.setup();
    await renderPage(<SignIn session={needsCode} passkeys={passkeys} />);
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.type(screen.getByRole("textbox", { name: "Setup code" }), "ASDFasdf#1");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    const message = await screen.findByRole("alert");
    expect(message.textContent).toBe("That doesn't look like a setup code. It looks like ABCD-1234-EF56-7890 and comes from Control Rod, not from you.");
    expect(message.id).toBe("setup-code-problem");
    expect(screen.getByRole("textbox", { name: "Setup code" }).getAttribute("aria-describedby")).toContain("setup-code-problem");
    expect(calls).toBe(0);
    // It clears as soon as the person edits the field.
    await user.type(screen.getByRole("textbox", { name: "Setup code" }), "x");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a refused code as one sentence, said once", async () => {
    server.use(
      http.post("*/auth/register/options", () =>
        HttpResponse.json({
          code: "setup-code",
          message: "That setup code doesn't match",
          change: "Use the code Control Rod printed when it started, or open the setup-code file in Control Rod's folder.",
        }, { status: 403 })),
    );
    const user = userEvent.setup();
    await renderPage(<SignIn session={needsCode} passkeys={passkeys} />);
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.type(screen.getByRole("textbox", { name: "Setup code" }), "0000-0000-0000-0000");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "That setup code doesn't match. Use the code Control Rod printed when it started, or open the setup-code file in Control Rod's folder.",
      ));
  });
});

describe("a setup link (#setup=...)", () => {
  const withHash = async (hash: string, run: () => Promise<void>) => {
    window.history.replaceState(null, "", `/${hash}`);
    try {
      await run();
    } finally {
      forgetSetupLink();
      window.history.replaceState(null, "", "/");
    }
  };

  it("fills the code and name, takes them out of the address, and sends the code only with the registration", async () => {
    let sent: unknown;
    server.use(http.post("*/auth/register/options", async ({ request }) => { sent = await request.json(); return HttpResponse.json({ options: { challenge: "c" } }); }),
      http.post("*/auth/register/verify", () => HttpResponse.json({ registered: true, signed_in: true, user: "Ben Huffer" })));
    await withHash(`#setup=${CODE}&name=Ben%20Huffer`, async () => {
      const user = userEvent.setup();
      await renderPage(<SignIn session={needsCode} passkeys={passkeys} />);
      expect(window.location.hash).toBe("");
      expect(window.location.href).not.toContain(CODE);
      expect(screen.getByText(/Setup code filled in from this computer\./)).toBeTruthy();
      expect(screen.queryByRole("textbox", { name: "Setup code" })).toBeNull();
      expect((screen.getByRole("textbox", { name: "Your name" }) as HTMLInputElement).value).toBe("Ben Huffer");
      await user.click(screen.getByRole("button", { name: "Continue" }));
      await waitFor(() => expect(sent).toEqual({ name: "Ben Huffer", setup_code: CODE }));
    });
  });

  it("lets the person type a code instead", async () => {
    await withHash(`#setup=${CODE}`, async () => {
      const user = userEvent.setup();
      await renderPage(<SignIn session={needsCode} passkeys={passkeys} />);
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Your name" }));
      await user.click(screen.getByRole("button", { name: "Type it instead" }));
      const field = screen.getByRole("textbox", { name: "Setup code" }) as HTMLInputElement;
      expect(field.value).toBe("");
      expect(document.activeElement).toBe(field);
      expect(screen.queryByText(/filled in from this computer/)).toBeNull();
    });
  });

  it("only drops the code when this machine is already set up", async () => {
    await withHash(`#setup=${CODE}`, async () => {
      await renderPage(<SignIn session={{ registered: true, signed_in: false } as never} passkeys={passkeys} />);
      expect(window.location.hash).toBe("");
      expect(heldSetupLink()).toBeUndefined();
      expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy();
    });
  });
});

describe("first run inside the desktop window", () => {
  const install = (open: () => Promise<boolean>) => {
    (window as unknown as { controlrodDesktop?: unknown }).controlrodDesktop = { isDesktop: true, openSetupInBrowser: open };
  };
  afterEach(() => { delete (window as unknown as { controlrodDesktop?: unknown }).controlrodDesktop; });

  it("offers one button that opens the browser, then waits", async () => {
    const open = vi.fn(async () => true);
    install(open);
    const user = userEvent.setup();
    await renderPage(<SignIn session={needsCode} passkeys={passkeys} />);
    expect(screen.getByRole("heading", { name: "Set up Control Rod" })).toBeTruthy();
    expect(screen.getByText("Creating your passkey needs your browser. It asks for your security key, phone or screen lock once.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Finish setup in your browser" }));
    expect(open).toHaveBeenCalledTimes(1);
    expect((await screen.findByRole("status")).textContent).toBe("Waiting for you to finish in the browser…");
    // The button stays, so the browser can be opened again.
    expect(screen.getByRole("button", { name: "Finish setup in your browser" })).toBeTruthy();
  });

  it("says so when the browser could not be opened", async () => {
    install(async () => false);
    const user = userEvent.setup();
    await renderPage(<SignIn session={needsCode} passkeys={passkeys} />);
    await user.click(screen.getByRole("button", { name: "Finish setup in your browser" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Could not open your browser\. Open http/);
  });
});

describe("passkey failures on the sign-in page (WEB-10)", () => {
  it("shows a closed passkey window in plain words, never the browser's error name", async () => {
    const { asPasskeyError } = await import("../lib/passkeyErrors.js");
    const raw = Object.assign(new Error("The operation either timed out or was not allowed.", { cause: new DOMException("x", "NotAllowedError") }), {
      name: "NotAllowedError",
      code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
    });
    const refusing: Passkeys = { get: async () => Promise.reject(asPasskeyError(raw)), create: async () => ({}) };
    server.use(http.post("*/auth/login/options", () => HttpResponse.json({ options: { challenge: "c" } })));
    const user = userEvent.setup();
    await renderPage(<SignIn session={{ registered: true, signed_in: false } as never} passkeys={refusing} />);
    await user.click(screen.getByRole("button", { name: "Sign in with passkey" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/passkey window closed or timed out/);
    expect(alert.textContent).not.toMatch(/NotAllowed|operation either/);
  });

  it("does not promise Touch ID on a computer that has none", async () => {
    const platform = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(navigator), "platform");
    Object.defineProperty(navigator, "platform", { configurable: true, get: () => "Win32" });
    try {
      await renderPage(<SignIn session={{ registered: true, signed_in: false } as never} passkeys={passkeys} />);
      expect(screen.getByText("Use the passkey on this computer. Windows Hello works.")).toBeTruthy();
      expect(screen.queryByText(/Touch ID/)).toBeNull();
    } finally {
      delete (navigator as unknown as Record<string, unknown>).platform;
      if (platform) Object.defineProperty(Object.getPrototypeOf(navigator), "platform", platform);
    }
  });
});

describe("first run with passkeys off (name only)", () => {
  const off = { registered: false, signed_in: false, setup_code_required: true, passkeys: "off" } as never;

  it("asks for a name and nothing else when the code came with the link, and calls setup", async () => {
    let sent: unknown;
    let passkeyCalls = 0;
    server.use(
      http.post("*/auth/setup", async ({ request }) => { sent = await request.json(); return HttpResponse.json({ registered: true, signed_in: true, user: "Ben" }); }),
      http.post("*/auth/register/options", () => { passkeyCalls++; return HttpResponse.json({ options: {} }); }),
    );
    window.history.replaceState(null, "", `/#setup=${CODE}`);
    try {
      const user = userEvent.setup();
      await renderPage(<SignIn session={off} passkeys={passkeys} />);
      expect(window.location.hash).toBe("");
      expect(screen.getByRole("heading", { name: "Set up Control Rod" })).toBeTruthy();
      expect(screen.getByText("Type your name and you are in. You can add a passkey later for extra protection.")).toBeTruthy();
      expect(screen.queryByRole("textbox", { name: "Setup code" })).toBeNull();
      // Nothing at all about the code: a name field and Start.
      expect(document.body.textContent).not.toMatch(/setup code|Type it instead/i);
      expect(document.body.textContent).not.toMatch(/Touch ID|Mac password/);
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Your name" }));
      const start = screen.getByRole("button", { name: "Start" }) as HTMLButtonElement;
      expect(start.disabled).toBe(true);
      await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
      await user.click(start);
      await waitFor(() => expect(sent).toEqual({ name: "Ben", setup_code: CODE }));
      expect(passkeyCalls).toBe(0);
    } finally {
      forgetSetupLink();
      window.history.replaceState(null, "", "/");
    }
  });

  it("shows the code field, with its help and shape check, when no code arrived", async () => {
    let calls = 0;
    server.use(http.post("*/auth/setup", () => { calls++; return HttpResponse.json({ registered: true, signed_in: true, user: "Ben" }); }));
    const user = userEvent.setup();
    await renderPage(<SignIn session={off} passkeys={passkeys} />);
    await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
    await user.type(screen.getByRole("textbox", { name: "Setup code" }), "nope");
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^That doesn't look like a setup code/);
    expect(calls).toBe(0);
  });

  it("does not offer the browser hand-off in the desktop window: the window itself sets up", async () => {
    (window as unknown as { controlrodDesktop?: unknown }).controlrodDesktop = { isDesktop: true, openSetupInBrowser: async () => true };
    try {
      await renderPage(<SignIn session={off} passkeys={passkeys} />);
      expect(screen.queryByRole("button", { name: "Finish setup in your browser" })).toBeNull();
      expect(screen.getByRole("textbox", { name: "Your name" })).toBeTruthy();
    } finally {
      delete (window as unknown as { controlrodDesktop?: unknown }).controlrodDesktop;
    }
  });

  it("says a refused code once, and shows the field to type it instead", async () => {
    server.use(http.post("*/auth/setup", () => HttpResponse.json({ code: "setup-code", message: "That setup code doesn't match", change: "Use the code Control Rod printed when it started, or open the setup-code file in Control Rod's folder." }, { status: 403 })));
    window.history.replaceState(null, "", `/#setup=${CODE}`);
    try {
      const user = userEvent.setup();
      await renderPage(<SignIn session={off} passkeys={passkeys} />);
      await user.type(screen.getByRole("textbox", { name: "Your name" }), "Ben");
      await user.click(screen.getByRole("button", { name: "Start" }));
      await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/^That setup code doesn't match\. Use the code/));
      expect(screen.getByRole("textbox", { name: "Setup code" })).toBeTruthy();
    } finally {
      forgetSetupLink();
      window.history.replaceState(null, "", "/");
    }
  });
});

describe("sign-in when nobody holds a passkey", () => {
  it("offers no passkey button and says how to get in", async () => {
    await renderPage(<SignIn session={{ registered: true, signed_in: false, passkeys: "off", has_passkey: false } as never} passkeys={passkeys} />);
    expect(screen.queryByRole("button", { name: "Sign in with passkey" })).toBeNull();
    expect(screen.getByText(/Open Control Rod from the desktop app, or run/).textContent).toBe(
      "Open Control Rod from the desktop app, or run controlrod open in a terminal. Either one signs you in.");
    expect(screen.getByText("controlrod open").tagName).toBe("CODE");
    expect(screen.getByRole("button", { name: "Copy controlrod open" })).toBeTruthy();
  });

  it("copies controlrod open to the clipboard and shows feedback", async () => {
    const user = userEvent.setup();
    await renderPage(<SignIn session={{ registered: true, signed_in: false, passkeys: "off", has_passkey: false } as never} passkeys={passkeys} />);
    await user.click(screen.getByRole("button", { name: "Copy controlrod open" }));
    expect(await navigator.clipboard.readText()).toBe("controlrod open");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Copied. Paste it in a terminal to sign in.");
  });

  it("falls back cleanly when the clipboard is unavailable", async () => {
    const user = userEvent.setup();
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    try {
      await renderPage(<SignIn session={{ registered: true, signed_in: false, passkeys: "off", has_passkey: false } as never} passkeys={passkeys} />);
      await user.click(screen.getByRole("button", { name: "Copy controlrod open" }));
      expect(screen.getByRole("button", { name: "Copy controlrod open" })).toBeTruthy();
      expect((await screen.findByRole("status")).textContent).toBe("Couldn't copy here. Select the command above and copy it by hand.");
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
  });

  it("falls back cleanly when writing to the clipboard is rejected", async () => {
    const user = userEvent.setup();
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      await renderPage(<SignIn session={{ registered: true, signed_in: false, passkeys: "off", has_passkey: false } as never} passkeys={passkeys} />);
      await user.click(screen.getByRole("button", { name: "Copy controlrod open" }));
      expect(writeText).toHaveBeenCalledWith("controlrod open");
      await waitFor(() =>
        expect(screen.getByRole("status").textContent).toBe("Couldn't copy here. Select the command above and copy it by hand."),
      );
      expect(screen.getByRole("button", { name: "Copy controlrod open" })).toBeTruthy();
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
  });

  it("says to add a passkey when passkeys are on and none exists", async () => {
    await renderPage(<SignIn session={{ registered: true, signed_in: false, passkeys: "on", has_passkey: false } as never} passkeys={passkeys} />);
    expect(screen.queryByRole("button", { name: "Sign in with passkey" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy controlrod open" })).toBeNull();
    expect(screen.getByText("controlrod passkey add").tagName).toBe("CODE");
  });

  it("keeps the passkey button when one exists", async () => {
    await renderPage(<SignIn session={{ registered: true, signed_in: false, passkeys: "off", has_passkey: true } as never} passkeys={passkeys} />);
    expect(screen.getByRole("button", { name: "Sign in with passkey" })).toBeTruthy();
  });
});
