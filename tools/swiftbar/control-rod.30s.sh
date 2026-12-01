#!/usr/bin/env bash
# Control Rod — SwiftBar macOS menu bar plugin (30s refresh)
# License: Apache-2.0
# Clean-room script reading Control Rod's read-only /control-room/summary endpoint.
# Zero tokens, zero secrets, zero external package dependencies.

set -u

CONTROLROD_URL="${CONTROLROD_URL:-http://127.0.0.1:7300}"
CONTROLROD_URL="${CONTROLROD_URL%/}"
SUMMARY_URL="${CONTROLROD_URL}/control-room/summary"
CONTROLROD_HOME="${CONTROLROD_HOME:-${HOME}/.controlrod}"
CLI_TOKEN_FILE="${CONTROLROD_HOME}/cli.token"

CURL_CFG=""
case "$CONTROLROD_URL" in
  http://127.0.0.1:*|http://localhost:*|http://\[::1\]:*)
    if [ -r "$CLI_TOKEN_FILE" ]; then
      TOKEN="$(tr -d '\r\n' < "$CLI_TOKEN_FILE" 2>/dev/null || true)"
      if [ -n "$TOKEN" ]; then
        CURL_CFG="header = \"Authorization: Bearer ${TOKEN}\""
      fi
    fi
    ;;
esac

if [ -n "$CURL_CFG" ]; then
  JSON_PAYLOAD="$(printf '%s\n' "$CURL_CFG" | curl -fsS --max-time 2 -H "Accept: application/json" -K - "$SUMMARY_URL" 2>/dev/null || true)"
else
  JSON_PAYLOAD="$(curl -fsS --max-time 2 -H "Accept: application/json" "$SUMMARY_URL" 2>/dev/null || true)"
fi

if [ -z "$JSON_PAYLOAD" ]; then
  echo "CR Offline | color=#9eb0c4"
  echo "---"
  echo "Control Rod is offline | color=#9eb0c4"
  echo "Endpoint: ${SUMMARY_URL} | size=11 color=#8b9db0"
  echo "---"
  echo "Open Control Room | href=${CONTROLROD_URL}/control-room"
  echo "Open Inbox | href=${CONTROLROD_URL}/inbox"
  echo "Refresh | refresh=true"
  exit 0
fi

render_with_python() {
  CONTROLROD_JSON="$JSON_PAYLOAD" python3 - "$CONTROLROD_URL" <<'PY'
import json
import os
import sys
from datetime import datetime, timezone

base_url = sys.argv[1]
raw = os.environ.get("CONTROLROD_JSON", "")
try:
    data = json.loads(raw)
except Exception:
    print("CR Offline | color=#9eb0c4")
    print("---")
    print("Invalid summary payload | color=#ff6b6b")
    print(f"Open Control Room | href={base_url}/control-room")
    print("Refresh | refresh=true")
    sys.exit(0)

NAMES = {
    "claude": "Claude Code",
    "codex": "Codex",
    "gemini": "Gemini CLI",
    "agy": "Antigravity",
    "cursor": "Cursor",
    "copilot": "GitHub Copilot",
    "opencode": "opencode",
    "opencode-go": "opencode Go",
    "grok": "Grok CLI",
    "amp": "Amp",
    "kiro": "Kiro",
    "factory": "Factory Droid",
    "windsurf": "Windsurf",
    "kilo": "Kilo Code",
    "warp": "Warp",
    "mistral": "Mistral Vibe",
    "zed": "Zed",
    "devin": "Devin",
}

def fmt_countdown(iso):
    if not iso:
        return None
    try:
        target = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        now = datetime.now(timezone.utc)
        mins = max(0, int((target - now).total_seconds() // 60))
        if mins < 1:
            return "<1m"
        if mins < 60:
            return f"{mins}m"
        hours, rem_m = divmod(mins, 60)
        if hours < 24:
            return f"{hours}h {rem_m}m" if rem_m else f"{hours}h"
        days, rem_h = divmod(hours, 24)
        return f"{days}d {rem_h}h" if rem_h else f"{days}d"
    except Exception:
        return None

scram = data.get("scram") or {}
scram_active = bool(scram.get("active"))
scram_drill = bool(scram.get("drill"))
waiting = int(data.get("waiting_on_you") or 0)
active_runs = int(data.get("active_runs") or 0)
held_cards = int(data.get("held_cards") or 0)
lowest = data.get("lowest_reserve")
local = data.get("local_inference")

parts = ["CR"]
bar_color = None
if scram_active:
    parts.append("DRILL" if scram_drill else "SCRAM")
    bar_color = "#ffb020" if scram_drill else "#ff6b6b"
elif isinstance(lowest, dict) and lowest.get("left_percent") is not None:
    pct = round(float(lowest["left_percent"]))
    parts.append(f"{pct}%")
    if lowest.get("tone") == "stuck":
        bar_color = "#ff6b6b"
    elif lowest.get("tone") == "needs":
        bar_color = "#ffb020"
else:
    parts.append("Nominal")

if isinstance(local, dict) and str(local.get("status", "")).lower() in ("online", "ready", "ok", "running"):
    tg = local.get("tg_tps")
    if isinstance(tg, (int, float)):
        parts.append(f"· {round(tg)}t/s")

if waiting > 0:
    parts.append(f"· ● {waiting}")
    if bar_color is None:
        bar_color = "#ffb020"

header = " ".join(parts)
if bar_color:
    print(f"{header} | color={bar_color}")
else:
    print(header)

print("---")
if scram_active:
    label = "DRILL SCRAM in force" if scram_drill else "SCRAM in force — all agents stopped"
    print(f"{label} | color={bar_color}")
else:
    print(f"Shift: {active_runs} active · {held_cards} held · {waiting} waiting on you")

if isinstance(lowest, dict) and lowest.get("ahead_of_pace"):
    pname = NAMES.get(lowest.get("provider_id", ""), lowest.get("provider_id", ""))
    print(f"Burn rate ahead of pace ({pname}) | color=#ffb020")

providers = data.get("providers") or []
print("---")
print("Fuel reserves | size=11 color=#8b9db0")
if not providers:
    print("No provider reserves reported | color=#9eb0c4")
else:
    for p in providers:
        pid = p.get("id", "unknown")
        name = NAMES.get(pid, pid)
        left = p.get("left_percent")
        pct_s = f"{round(float(left))}%" if isinstance(left, (int, float)) else "—"
        cd = fmt_countdown(p.get("resets_at"))
        paused = " [paused]" if p.get("paused") else ""
        suffix = f" (refuels in {cd})" if cd else ""
        tone = p.get("tone", "ok")
        tcolor = " color=#ff6b6b" if tone == "stuck" else (" color=#ffb020" if tone == "needs" else "")
        print(f"{name}: {pct_s}{suffix}{paused} | font=Menlo size=12{tcolor}")

if isinstance(local, dict):
    print("---")
    engine = local.get("engine", "local")
    status = str(local.get("status", "offline"))
    print(f"On-site generator ({engine}) | size=11 color=#8b9db0")
    if status.lower() in ("online", "ready", "ok", "running"):
        model = local.get("model_id") or "online"
        tg = local.get("tg_tps")
        pp = local.get("pp_tps")
        kv = local.get("kv_cache_hit_ratio")
        metrics = []
        if isinstance(tg, (int, float)) and isinstance(pp, (int, float)):
            metrics.append(f"TG/PP {round(tg)}/{round(pp)} tok/s")
        elif isinstance(tg, (int, float)):
            metrics.append(f"TG {round(tg)} tok/s")
        if isinstance(kv, (int, float)):
            metrics.append(f"KV {round(kv * 100)}%")
        detail = " · ".join(metrics) if metrics else "ready"
        print(f"{model}: {detail} | font=Menlo size=12")
    else:
        print(f"Status: {status} | color=#9eb0c4")

print("---")
print(f"Open Control Room | href={base_url}/control-room")
print(f"Open Inbox ({waiting}) | href={base_url}/inbox")
if scram_active:
    print(f"Open Plant / SCRAM Review | href={base_url}/plant color=#ff6b6b")
print("Refresh | refresh=true")
PY
}

render_with_jq() {
  local scram_active scram_drill waiting active held low_pct low_tone local_status local_tg
  scram_active="$(printf '%s' "$JSON_PAYLOAD" | jq -r '.scram.active // false')"
  scram_drill="$(printf '%s' "$JSON_PAYLOAD" | jq -r '.scram.drill // false')"
  waiting="$(printf '%s' "$JSON_PAYLOAD" | jq -r '.waiting_on_you // 0')"
  active="$(printf '%s' "$JSON_PAYLOAD" | jq -r '.active_runs // 0')"
  held="$(printf '%s' "$JSON_PAYLOAD" | jq -r '.held_cards // 0')"
  low_pct="$(printf '%s' "$JSON_PAYLOAD" | jq -r 'if .lowest_reserve.left_percent != null then (.lowest_reserve.left_percent | round | tostring) else "" end')"
  low_tone="$(printf '%s' "$JSON_PAYLOAD" | jq -r '.lowest_reserve.tone // "ok"')"
  local_status="$(printf '%s' "$JSON_PAYLOAD" | jq -r '.local_inference.status // ""' | tr '[:upper:]' '[:lower:]')"
  local_tg="$(printf '%s' "$JSON_PAYLOAD" | jq -r 'if .local_inference.tg_tps != null then (.local_inference.tg_tps | round | tostring) else "" end')"

  local title="CR"
  local color=""
  if [ "$scram_active" = "true" ]; then
    if [ "$scram_drill" = "true" ]; then
      title="CR DRILL"
      color="color=#ffb020"
    else
      title="CR SCRAM"
      color="color=#ff6b6b"
    fi
  elif [ -n "$low_pct" ]; then
    title="CR ${low_pct}%"
    if [ "$low_tone" = "stuck" ]; then
      color="color=#ff6b6b"
    elif [ "$low_tone" = "needs" ]; then
      color="color=#ffb020"
    fi
  else
    title="CR Nominal"
  fi

  case "$local_status" in
    online|ready|ok|running)
      if [ -n "$local_tg" ]; then
        title="${title} · ${local_tg}t/s"
      fi
      ;;
  esac

  if [ "$waiting" -gt 0 ] 2>/dev/null; then
    title="${title} · ● ${waiting}"
    if [ -z "$color" ]; then
      color="color=#ffb020"
    fi
  fi

  if [ -n "$color" ]; then
    echo "${title} | ${color}"
  else
    echo "${title}"
  fi

  echo "---"
  echo "Shift: ${active} active · ${held} held · ${waiting} waiting on you"
  echo "---"
  echo "Fuel reserves | size=11 color=#8b9db0"
  printf '%s' "$JSON_PAYLOAD" | jq -r '.providers[]? | "\(.id): \(if .left_percent != null then ((.left_percent | round | tostring) + "%") else "—" end)\(if .paused then " [paused]" else "" end) | font=Menlo size=12"'
  echo "---"
  echo "Open Control Room | href=${CONTROLROD_URL}/control-room"
  echo "Open Inbox (${waiting}) | href=${CONTROLROD_URL}/inbox"
  echo "Refresh | refresh=true"
}

if command -v python3 >/dev/null 2>&1; then
  render_with_python
elif command -v jq >/dev/null 2>&1; then
  render_with_jq
else
  echo "CR Online | color=#9eb0c4"
  echo "---"
  echo "Install jq or python3 for detailed telemetry"
  echo "Open Control Room | href=${CONTROLROD_URL}/control-room"
  echo "Open Inbox | href=${CONTROLROD_URL}/inbox"
  echo "Refresh | refresh=true"
fi
