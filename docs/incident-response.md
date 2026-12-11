# When something goes wrong

Four steps. Each one uses something Control Rod already has.

## 1. Stop

Press **SCRAM** on the board, or the stop button in the card drawer. Running agents stop at once. Their output is kept privately with its digests, so nothing is lost and nothing lands.

## 2. Look

```sh
controlrod audit status
```

This checks the flight log's hash chain and shows what ran: which agent, which model, which files each patch touched, and any instruction-file edits the firewall noted. `controlrod tui` shows the same picture live.

## 3. Keep the proof

```sh
controlrod audit export --out incident-2026-12-11
pnpm cr verify <bundle>.json
```

The export writes the rollup, a readable report, `exceptions.csv` (failed runs, stops and firewall notes, the place to start) and `ai-inventory.csv` (which agents and models ran). Anyone can check a sealed bundle on their own machine, with no sign-in and no database ([auditing](auditing.md)).

## 4. Fix and learn

Send the card back with a note, or close it. When an attack got through, add a case to `tests/redteam/catalog.yaml` so the next run is tested against it ([threat model](threat-model.md)).

The steps follow the usual incident cycle of prepare, detect, contain and recover (NIST SP 800-61 Rev. 3, for orientation). Your organization's own incident program decides who is told and when.
