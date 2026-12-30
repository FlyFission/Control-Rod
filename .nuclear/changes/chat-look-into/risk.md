# Risk: Look into work from Chat

| Risk | Treatment |
|---|---|
| Code goes to a company the owner did not mean | Nothing is read until the owner picks it. The line beside Send names the companies and what they can look into. The pick is by repository, and an id that is not in the Repo folders is refused. |
| Secrets leave with the code | Only files git follows are read. Names that usually hold passwords or keys are refused in every look-up, including diffs and searches. Diffs are hidden with the whole file in view. A diff from GitHub shows parts of files, so there only lines that look like a key are hidden. Known token formats, private keys and this computer's own secret values are hidden in the rest. A search that matches only hidden text answers the same as one that matches nothing, so a secret cannot be guessed piece by piece. Residual: a secret in an unusual form in a tracked file. The guide says so. |
| Text in a repository, issue or comment gives the assistant orders | Results are marked as data. The assistant can only look up more in the same place. Web search is refused in the same question, so there is no route out. Residual: an answer can be wrong or misleading, and a link in it opens only on a press. |
| A look-up changes something or runs code | The list has no writing entry. Git runs without hooks, external diff or text conversion, takes paths literally and refuses names that look like options. GitHub is only read. Residual: uncommitted changes are compared by git with the repository's own filters, as any git status there does. |
| A path leads out of the repository | Paths are normalised and refused when they leave it. Links are never followed. |
| Someone else on the team reads the owner's code | The list, the status, the look-ups and the file view are for the owner of the computer. |
| An assistant loops and uses up the plan | At most 12 rounds of eight look-ups and 400,000 characters for one answer, less for a model on this computer. Stop ends it. |
| A person trusts a place that is not there | Places open the exact lines at the commit the assistants read. Every look-up is listed under the answer. |

## Selected mode

- **Mode:** Standard
- Basis: new content sent to outside assistants, chosen by the owner each time, with no authority to act.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner can ask about their work and the repositories they pick, and open the lines behind an answer. A look-up that writes, reads outside the picked repository, returns a file that holds secrets by name, or serves anyone but the owner blocks release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
