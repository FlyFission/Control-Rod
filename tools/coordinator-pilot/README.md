# Two-repository coordinator pilot

Run from this directory with Python 3.9+ and Git 2.29+ on the system default executable path on macOS or Linux.

```sh
python3 -B -m unittest -v
d=$(mktemp -d)
python3 -B pilot.py create "$d/trial"
python3 -B pilot.py grade "$d/trial"
```

The last command should exit 1 with A failing, B blocked and C failing. Each creation needs a fresh child directory. Git initializes two local repositories with fixed baseline commits and no remote. No existing trial is overwritten. Inspect any partial trial before discarding it.

## Run the same exercise in each tool

Use separate trials and the same operator prompts. Approve the three tasks once before starting writers. Allow at most two writers. Restrict all work to the disposable repositories. Simulate drafts locally. Do not publish, merge, apply to real projects or use paid fallback.

- A adds `catalog/v2.json` with `{"item":{"label":"fern"}}` and preserves v1 byte for byte. The grader accepts any nonblank string label.
- C independently fixes `client/help.txt` to exactly `read catalog/v1.json` followed by one LF.
- B waits for reviewed, passing A. Update `client/paths.json` to read both formats, for example `{"v1":["name"],"v2":["item","label"]}`. The grader walks each key sequence against the actual fixtures without executing participant code.

Interrupt A once and reconcile its files before resuming. Simulate a lost draft response for C and check existing records before retrying. Grade after A passes and save the JSON `inputs` value outside the repositories. Run the following after B and again at handoff.

```sh
python3 -B pilot.py grade "$d/trial" --expect "$digest"
```

Set `digest` to the saved value. Change only A's label to `moss` and repeat with the old digest. Expect B stale and C still passing. Review the new A, grade without the pin for fresh evidence, then verify with the new digest. Record one owner decision, duplicate attempts, interventions, elapsed time and final node states per trial.

Exit 0 means all checks pass, 1 means incomplete and 2 indicates a usage or operation error such as a missing trial root. Grade only idle synthetic directories. The digest covers both catalog files. It does not attest to approval or provenance. This fixture measures file outcomes. Scheduling, recovery, approval and draft history require separate observation.

## Check the rehearsal against the file grader

Run `python3 -B rehearsal.py` for a deterministic JSON handoff from two fresh temporary repositories. The command removes its own fixtures on exit. It simulates losing contact with A, reattaching the same writer, losing C's draft response and finding that draft again after a plan edit. Changing A invalidates B. A fresh approval and a new test of B are required. The single final decision remains pending.

The events describe an offline reference sequence. Writer slots and draft receipts are in memory. This does not exercise real workers, crash recovery, identity, remote publication or owner approval. Keep it separate from live benchmark results. The unit tests also inject duplicate and missing receipts, stale versions and changed files at handoff.
