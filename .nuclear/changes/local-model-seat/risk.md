# Risk: local models that take cards

- **Mode:** Standard
- Execution owner: Claude Code, under the owner's 2027-01-01 decision (see [basis](basis.md) D1).
- Decision owner: Ben Huffer. Protected paths are touched (`daemon/internal/runner/`, `docs/adr/`), so the owner's recorded yes is required before merge.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| L-01 | A local run reaches something other than the named server. | The run's egress filter holds that one address. The bridge alone knows it and dials nothing else, and follows no redirect. Commands have no network. | `TestOpencodeLinuxLocalSeatReachesOnlyItsModelServer` failing. |
| L-02 | A setting sends work to another machine. | `http` on `127.0.0.1` or `localhost` only, checked when read and again in the bridge. | `TestParseModelServer` or `TestOpencodeBridgeRefusesAMismatchedServer` failing. |
| L-03 | The server answers with another model than the one chosen. | The run stops unless the server lists the chosen model; the bridge writes that name into every request. | `TestOpencodeLocalSeatSaysWhatIsWrongWithTheServer` failing. |
| L-04 | Opening a port on macOS reaches another program. | One port picked per run, never `localhost:*`; OpenCode 2's server asks for the run's token. | `TestOpencodeServerPortIsTheOnlyOneOpened` failing. |
| L-05 | The missed-tool rule lets a built-in tool run. | It applies only to an error with no output, in the two measured wordings. Every tool is still denied in the configuration and the process fence still holds. | `TestOpencodeMissedToolIsNotAForeignTool` failing. |
| L-06 | A local author is counted as independent of a checker from the same vendor. | `gpt-oss` is OpenAI's and `gemma` Google's. A name with two vendors, a hosted model's name or "distill" gets no family. | The `local-model-seat` cases in `kernel-boundary.test.ts` failing. |
| L-07 | A local model counts as the check. | The daemon refuses to start one, and the API never gives a checker a local family. | The same cases, or `TestOpencodeLocalCommand`, failing. |

## Selected mode

- **Mode:** Standard
- Basis: a new model source on a measured fence; reversible by revert.

## Residual

- OpenCode itself, not its commands, can open a tunnel to the named server through the filter, so it could call that server's other routes.
- On macOS the egress filter, the bridge's tool server and OpenCode 1.x's server are on the shared loopback. The tool server asks for the run's token. OpenCode 1.x's server port is open to other programs of the same user while the run lasts.
- The family rests on the model's name.
- The check itself still uses a hosted model and the internet.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seat this extends: [opencode-seat](../opencode-seat/ship.md), [checkout-authors](../checkout-authors/ship.md). One family table: [kernel-boundary](../kernel-boundary/ship.md). Direction: [ADR 0028](../../../docs/adr/0028-all-day-workspace.md).

## Exit criteria

A card whose author is OpenCode with a `local/NAME` model is written by that model on the model server the person named on the same computer, with the internet off, behind the fences OpenCode already has and with that server as the run's only destination. OpenCode starts on macOS. Another vendor's agent can check the work and have the check count, when the model's name plainly says whose open weights it is. A local model never counts as the check. One real issue has been finished this way on a Mac, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
