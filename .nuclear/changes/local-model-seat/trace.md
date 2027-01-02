# Trace: local models that take cards

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| LM-01 A named local model writes a card's work with the internet off. | model endpoint, provider configuration | `TestOpencodeLocalSeatReachesOnlyItsModelServer`, `TestCheckoutAuthorQualification` with real OpenCode | implemented and tested |
| LM-02 Only the named server is reachable. | adapter, bridge, filter | `TestOpencodeLinuxLocalSeatReachesOnlyItsModelServer`, `TestOpencodeLocalCommand`, `TestParseModelServer` | implemented and measured on Linux |
| LM-03 Only the chosen model is asked for. | bridge | `TestOpencodeLocalSeatSaysWhatIsWrongWithTheServer` | implemented and tested |
| LM-04 OpenCode starts where the loopback is shared. | one server and port per run | `TestOpencodeServerPerVersion`, `TestOpencodeServerPortIsTheOnlyOneOpened` | implemented; see verification for the Mac |
| LM-05 A mistaken tool name does not end the run. | missed-tool rule | `TestOpencodeMissedToolIsNotAForeignTool`, `TestOpencodeBridgeFailsClosed` | implemented and tested |
| LM-06 Another vendor's check counts on local work; a local check never does. | `local_families`, `authorIdentityOf` | `kernel-boundary.test.ts` | implemented and tested |
| LM-07 The picker lists the server's models. | probe | `TestLocalSeatModelsComeFromTheNamedServer` | implemented and tested |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seat this extends: [opencode-seat](../opencode-seat/ship.md), [checkout-authors](../checkout-authors/ship.md). One family table: [kernel-boundary](../kernel-boundary/ship.md). Direction: [ADR 0028](../../../docs/adr/0028-all-day-workspace.md).

## Exit criteria

A card whose author is OpenCode with a `local/NAME` model is written by that model on the model server the person named on the same computer, with the internet off, behind the fences OpenCode already has and with that server as the run's only destination. OpenCode starts on macOS. Another vendor's agent can check the work and have the check count, when the model's name plainly says whose open weights it is. A local model never counts as the check. One real issue has been finished this way on a Mac, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
