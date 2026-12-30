# Chat from your phone

Control Rod runs on your computer. This page puts it on your phone's Home Screen, reachable from anywhere through [Tailscale](https://tailscale.com), a private network between your own devices. Your computer stays the engine, so keep it on and awake.

On a phone, Chat fills the screen. The top row also shows how many cards wait on you and opens the Inbox, where you answer them. **Code** opens the Board.

## MacBook pilot from source

For a prerelease checkout, keep the pilot separate from an installed copy. Use the [source prerequisites](../README.md) and a dedicated browser profile. Check that port 7300 is free and that Tailscale Serve has no existing route on 8443. Leave existing routes alone. From the reviewed checkout in Terminal, run the following in a fresh shell.

```sh
export CONTROLROD_HOME="$HOME/.controlrod-chat-pilot"
unset CONTROLROD_DATABASE_URL CONTROLROD_EXTERNAL_DATABASE CONTROLROD_ORIGIN CONTROLROD_RP_ID CONTROLROD_PASSKEYS CONTROLROD_PORT CONTROLROD_CHAT
pnpm install --frozen-lockfile && pnpm cr doctor && pnpm cr start -b
```

Keep that shell open for setup. In a new shell, return to this checkout and repeat the export and unset lines first. Use **pnpm cr** in place of **controlrod** throughout this guide, including for rollback. Use `pnpm cr restart -b` to keep the terminal available. The pilot starts the normal stack, including the coding daemon. Leave Code idle.

Finish owner setup on the Mac before sharing the address. Open Chat and check **Set up assistants**. Use [the sign-in table](chat-pilot.md#your-assistants) if a provider is missing. A local model is optional. Ask each provider a public sample question and check the name beneath the composer. Keep private work out of the pilot.

## Set it up once

1. Install Tailscale on the computer and on the phone, and sign in to the same account on both.
2. On the computer, give Control Rod a private HTTPS address:

   ```sh
   tailscale serve --bg --https=8443 7300
   ```

   On a Mac, `tailscale` works in the terminal once you install it from the app's **Settings**, under **CLI integration**. With the App Store version, use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` in its place.

   It prints the address, for example `https://studio.example.ts.net:8443`. Port 8443 leaves anything you already serve on the main address alone; `tailscale serve status` lists what is in use. The first time, it may ask you to turn on HTTPS certificates for your network. Only devices on your Tailscale network can open the address.
3. Save the address, restart, and add a passkey for it:

   ```sh
   controlrod team https://studio.example.ts.net:8443
   controlrod restart
   controlrod passkey add
   ```

   Save the passkey in a password manager your phone shares, such as iCloud Keychain or Google Password Manager. From now on you use this address on the computer too.
4. On the phone, open the address and sign in with that passkey. Then add it to the Home Screen:
   - **iPhone:** in Safari, **Share**, then **Add to Home Screen**.
   - **Android:** in Chrome, the menu, then **Add to Home screen**.

Open it from the new icon. It keeps its own sign-in, so it may ask for the passkey once more.

## Your assistants

Chat is the first screen once an assistant is ready. ChatGPT, Claude and Gemini answer through the sign-ins on your computer, so the phone needs none. [chat-pilot.md](chat-pilot.md) covers signing in and choosing. Until then the Home Screen app opens the Board.

## Verify the handoff

1. Open the same private HTTPS address on both devices. On the Mac, start a new chat with a unique, harmless phrase. On the phone, reopen it from History and reply. Confirm the reply appears on the Mac after refresh.
2. Start a two-assistant Council. Check the companies beneath Send, switch away from Safari, then return. Confirm one conversation resumes. Try Stop during a second sample and check that it stays stopped after reload.
3. If the address fails, check `pnpm cr status` for the pilot and `tailscale serve status` on the Mac. A missing passkey usually means you opened a different hostname or saved it outside the shared keychain. Reopen the exact HTTPS address before adding another key.

## Day to day

- **An answer keeps going when you leave the app.** Come back and it continues from the last part your phone received.
- **Return starts a new line** on a touch keyboard, and the button sends.
- **"Your Control Rod computer can't be reached"** means Tailscale is off on the phone, the computer is asleep, or Control Rod is stopped. The app stores only that page on the phone, never your conversations.
- **Lost phone:** remove it from your Tailscale network, then use **Sign out everywhere** in Control Rod.

To undo the setup, run `controlrod team --off`, `tailscale serve --https=8443 off` and `controlrod restart`.
