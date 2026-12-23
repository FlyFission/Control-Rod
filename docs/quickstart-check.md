# Try the blind checker in 30 seconds (`controlrod check`)

You do not have to adopt the full board or set up a local database to see what Control Rod catches.

`controlrod check` runs Control Rod's **cross-vendor blind checker** directly on any git branch, pull request diff, or patch file against your acceptance criteria—using the CLI subscriptions you are already signed in to (`Claude Code` and `Codex`).

![Control Rod verifiable PR receipt](assets/readme/pr-receipt-card.svg)

## Why start here?

- **Zero API keys, zero cloud account:** uses your existing `claude` and `codex` CLI logins.
- **Enforced vendor separation:** if `claude` (Anthropic) wrote the branch, `controlrod check` requires a distinct vendor family such as `codex` (OpenAI) to check it—and refuses same-vendor self-checking (`exit 2`).
- **Blind by construction:** the checker receives only the resolved `base..head` diff and the acceptance criteria, inside a read-only source mount with native CLI sandbox confinement (`bubblewrap` on Linux / WSL2, `sandbox-exec` on macOS). It never sees the author's prompt or chain-of-thought.
- **Protect the rubric:** pass `--criteria <file> --criteria-ref <trusted-base-ref>` to read the criteria from the base branch, so an author branch cannot weaken its own checklist. The GitHub Action does this by default for criteria files; the CLI does it only when you pass `--criteria-ref`.

---

## Option 1: Run locally on any git branch

Install Control Rod once; it includes `controlrod check`. Only the checker's CLI (here `codex`) has to be installed and signed in; the author runtime is just declared:

```sh
curl -fsSL https://flyfission.github.io/Control-Rod/install.sh | sh
```

Want only the checker, with Go `1.24+`? Build it from the root of this repository instead:

```sh
go -C daemon build -o ~/.local/bin/controlrod ./cmd/controlrod
```

If `~/.local/bin` is not on your `PATH`, run it as `~/.local/bin/controlrod`.

On Linux the checker runs inside bubblewrap. Install bubblewrap and socat, and on Ubuntu 24.04 and later allow bubblewrap to create a sandbox, as [Linux setup](daemon.md#linux-setup) shows. Without that step `controlrod check` refuses with exit code 2 and says why.

If you also install the full app later, delete this binary first: `pnpm cr link` puts its own `controlrod` at the same path and will not replace a file it did not write. The linked `controlrod check` works the same.

Then, inside **any git repository** where an agent just wrote changes on a branch:

```sh
controlrod check \
  --author-runtime claude \
  --checker codex \
  --base main \
  --head HEAD \
  --criteria-text "1. Callback rejects missing or mismatched PKCE state before token exchange.
2. Expired state cookies return 401 and clear session state.
3. No test assertions were weakened or skipped." \
  --output markdown
```

### Exit codes (built for scripts and CI gates)

| Exit code | Meaning |
|---:|---|
| `0` | **Pass** — blind checker verified the diff against the criteria with no blocking findings |
| `1` | **Fail or inconclusive** — checker found a defect, missing evidence, or could not verify |
| `2` | **Refused** — invalid input, same-vendor checker (`claude` checking `claude`), or sandbox preflight refusal |

---

## Option 2: Drop into GitHub Actions (`packages/check-action`)

[`packages/check-action/action.yml`](../packages/check-action/action.yml) ships a reusable composite GitHub Action that computes `git merge-base`, reads the acceptance criteria from the **base commit** by default (so a PR cannot edit its own acceptance criteria), strips secrets from the agent environment, and writes a Markdown receipt to the job summary.

```yaml
jobs:
  blind-check:
    # Pull requests from forks skip the job (see the fork note below).
    if: github.event.pull_request.head.repo.full_name == github.repository
    # A self-hosted runner where the checker CLI is installed and signed in.
    runs-on: [self-hosted, linux]
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: FlyFission/Control-Rod/packages/check-action@<pinned-commit-sha>
        with:
          author-runtime: claude
          checker-runtime: codex
          criteria: docs/acceptance.md
          post-comment: "false"
```

The action builds or finds `controlrod`, but it does not install the checker CLI or sign it in. A GitHub-hosted runner such as `ubuntu-latest` has neither, so use a self-hosted runner where the checker CLI (for example `codex`) is installed and signed in, and where its native sandbox can run. Do not run it on pull requests from forks: the checker runs under your sign-in on your machine and reads the stranger's diff. See [`packages/check-action/README.md`](../packages/check-action/README.md) for what the runner needs, the fork rules, the full security model and the inputs.

---

## Option 3: Generate & verify a human-signed PR receipt offline

When you run work through the full Control Rod workspace (`pnpm cr start`), accepting a package with your passkey writes the author trace, the blind checker's verdict and your WebAuthn signature to an append-only SHA-256 event chain, which you then seal from **Records**.

Export the package's inclusion proof (`GET /packages/:id/proof` or from the **Records** page) and generate a tamper-evident Markdown PR receipt:

```sh
pnpm cr receipt inclusion-proof.json --out pr-receipt.md
```

Write the file with `--out`. Only the receipt goes into it. A redirect (`> pr-receipt.md`) would also catch a line pnpm prints before the command runs, and that extra line makes the check below fail.

Anyone—a teammate, reviewer, client, or auditor—can verify that receipt **completely offline** without a Control Rod server, database, or account:

```sh
pnpm cr verify --receipt pr-receipt.md inclusion-proof.json
```

If a single character of the verdict, author, accepting person, revision, or `diff_sha256` in `pr-receipt.md` was edited after signing, `pnpm cr verify` fails closed.

What this proves: the receipt matches the sealed event bundle. The seal is checked against the public key carried in the bundle, so on its own it does not prove who owns that key or re-check each passkey assertion; the receipt says so with an **UNVERIFIED SEAL KEY** line. If you already trust the signer's key, add `--trusted-key <that key's SHA-256>` and the check also fails unless the seal was made with that key. See [docs/auditing.md](auditing.md#checking-against-a-key-you-already-trust).

> **Honesty note on standalone vs. governed receipts:** A standalone `controlrod check` run has no Control Rod control plane or passkey ceremony behind it, so its output marks `--author-runtime` as `(caller-declared, unverified)` and never claims verified human passkey acceptance. Full governed receipts come from `pnpm cr receipt <inclusion-proof.json>`.

---

## Option 4: Ask for the check from inside Claude Code or Codex (preview)

If the work was just written in an agent session, you can ask for the check there. The plugin in [`plugins/controlrod`](../plugins/controlrod/README.md) adds two skills: `check` sets up and runs `controlrod check` on the current branch, and `doctor` reports whether this machine can run one. They drive the command you built in Option 1 and ship no program of their own.

```sh
# Claude Code
claude plugin marketplace add FlyFission/Control-Rod
claude plugin install controlrod@control-rod

# Codex (UNTESTED: the command form exists in Codex CLI 0.172.0, but this
# repository has not been added or installed from in Codex)
codex plugin marketplace add FlyFission/Control-Rod
# then install Control Rod from /plugins, or: codex plugin add controlrod@control-rod
```

Then ask your agent for "a Control Rod check on this branch". It works out the author and the range, settles the criteria with you, shows the plan, and runs once after your yes.

Running a check sends the diff and your criteria to the checker vendor's CLI, and the skill names that vendor in its plan before it runs. The plugin itself ships no program and downloads nothing.

The agent you are asking is usually the author, so the skill is written to keep its hands off the rubric: it never writes the criteria (it asks you for them, or hands you an empty template to fill in), never changes them after a result, and never reruns with another checker to get a pass. Those are instructions to an agent, and an agent can ignore instructions. What `controlrod check` enforces by itself still holds: a checker from a different vendor family, a checker that sees only the diff and the criteria, and criteria read from the base branch when you pass `--criteria-ref`.

Preview status: the Claude Code manifests pass `claude plugin validate --strict` and the plugin installs from a local checkout. Installing from GitHub, the Codex install, and a check started from a skill with live sign-ins are not yet verified.
