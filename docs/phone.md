# Chat from your phone

Control Rod runs on your computer. This page puts it on your phone's Home Screen, reachable from anywhere through [Tailscale](https://tailscale.com), a private network between your own devices. Your computer stays the engine, so keep it on and awake.

On a phone, Chat fills the screen. The top row also shows how many cards wait on you and opens the Inbox, where you answer them. **Code** opens the Board.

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

## Turn on Chat

Chat is an opt-in pilot: read [chat-pilot.md](chat-pilot.md) first for its setup and limits. It is on when Control Rod starts with `CONTROLROD_CHAT=1`, and it answers with the local model named in `CONTROLROD_CHAT_MODEL`. With Chat off, the Home Screen app opens the Board.

## Day to day

- **An answer keeps going when you leave the app.** Come back and it continues from the last part your phone received.
- **Return starts a new line** on a touch keyboard, and the button sends.
- **"Your Control Rod computer can't be reached"** means Tailscale is off on the phone, the computer is asleep, or Control Rod is stopped. The app stores only that page on the phone, never your conversations.
- **Lost phone:** remove it from your Tailscale network, then use **Sign out everywhere** in Control Rod.

To undo the setup, run `controlrod team --off`, `tailscale serve --https=8443 off` and `controlrod restart`.
