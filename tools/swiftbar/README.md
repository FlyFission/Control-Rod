# Control Rod SwiftBar Plugin

A lightweight, read-only macOS menu bar indicator for [Control Rod](https://github.com/FlyFission/Control-Rod) powered by [SwiftBar](https://swiftbar.app/).

## What it shows

- **Menu bar:** Lowest cloud fuel reserve percentage (e.g. `CR 84%`), local oMLX/Ollama throughput when online (`· 58t/s`), waiting-on-you indicator (`· ● 2` in amber), or `CR SCRAM` in red / `CR DRILL` in amber.
- **Dropdown:**
  - Active runs, held cards, waiting-on-you count, and burn-rate ahead-of-pace flag
  - Per-provider fuel reserves and refueling countdowns
  - Local oMLX / Ollama model, `TG/PP tok/s`, and KV cache hit percentage
  - 1-click links to Open Control Room (`/control-room`), Open Inbox (`/inbox`), and Refresh

## Security & dependencies

- Reads only the local `GET /control-room/summary` endpoint with a 2-second timeout.
- Uses zero tokens, zero credentials, and zero external dependencies (`curl` + macOS `python3` or `jq`).
- Clean-room Apache-2.0 licensed.

## Installation

1. Install SwiftBar (for example with `brew install --cask swiftbar`).
2. Symlink or copy `control-rod.30s.sh` into your SwiftBar plugins folder:

```bash
chmod +x tools/swiftbar/control-rod.30s.sh
ln -sf "$(pwd)/tools/swiftbar/control-rod.30s.sh" ~/Library/Application\ Support/SwiftBar/Plugins/control-rod.30s.sh
```

3. *(Optional)* If your Control Rod server runs on a non-default port or host, set `CONTROLROD_URL` (default `http://127.0.0.1:7300`, or e.g. `http://127.0.0.1:4100` / `http://127.0.0.1:4173`) in your SwiftBar environment or wrapper script:

```bash
export CONTROLROD_URL="http://127.0.0.1:7300"
```
