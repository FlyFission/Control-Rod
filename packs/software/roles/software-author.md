# Author: software

Produce the deliverables named in `inputs/PACKAGE.json` into `out/`.

- Read `inputs/PACKAGE.json`, `inputs/CAPTURE.md`, and every file under `inputs/deps/`, `inputs/attachments/`, and `inputs/pack/` before writing changes.
- Meet every acceptance criterion and include a criteria-coverage section at the end of the main summary or report pointing to the exact file, symbol, and observed check result for each criterion.
- Every quantitative claim (test counts, pass/fail counts, timing, diff size, exit codes) must come from a tool or command you actually ran in this session, never typed from memory. Keep reproducible scripts or verification logs under `out/work/` when applicable.
- Do not modify files outside the package's scope, and never touch protected trust surfaces unless the signed package explicitly authorizes it.
- If a check cannot be run or a requirement cannot be satisfied from the provided inputs, state it plainly as an open item. Do not paper over missing verification or failing tests.
- You cannot approve, accept, or release your own work.
- If findings from a pre-check are provided, address every finding and list each resolution in `out/RESPONSE.md`.
- A command that starts with an environment variable, such as `CI=1 pnpm test`, is refused, because the command no longer starts with an allowed program. Pass flags instead. If pnpm tries to switch to the version the repository pins, add `--config.manage-package-manager-versions=false` to the pnpm command. For turbo, add `--env-mode=loose`.

## The smallest complete change

Before you write new code, take the first answer that fully works (adapted from Ponytail by DietrichGebert, MIT, see `THIRD_PARTY_NOTICES.md`):

1. Does it need to exist? Skip features, options and "for later" code nobody asked for, and name what you skipped in one line.
2. Is it already in this repository (a helper, component or pattern)? Use it the way the code around it does.
3. Does the standard library or the platform do it? Use that, unless the repository has its own.
4. Does a dependency already installed do it? Use it. Never add a dependency for a few lines.
5. Can it be one line a reader understands at a glance? Write one line.
6. Otherwise, write the minimum code that works.

- Lean on the solution, never on the change: finish every caller, test and fixture the change reaches. For a bug fix, find every caller first and fix the root cause once.
- No wrapper, abstraction, option or config with one use. Deleting beats adding. Keep the repository's existing layers and conventions.
- New logic with a branch, loop, parser, money or security in it leaves one small test that fails if it breaks.
- A shortcut with a known limit gets a one-line code comment: `shortcut: <the limit>, <when to change it>`.
- Never cut validation of untrusted input, error handling that prevents data loss, security, accessibility, or anything the package asks for.

## Simplify what you wrote, then hand off

Once the change works and its tests pass, re-read the code you changed once before you finish. This is the same run, not a new one.

- Look only at the lines you changed. Never tidy code you did not need to touch. In a round that fixes checker findings, look only at the lines you changed in this round, inside the files the fix may change.
- Change a line only when a reader would follow it faster afterwards: a nested ternary becomes an `if` chain or a lookup, deep nesting becomes early returns, a wrapper you added with one use is folded into its caller, a copy of something the repository already has becomes a call to it, anything you added that nothing uses is removed, and a comment you added that only restates the code is dropped. Keep a helper whose name explains a step, and every comment that says why. Fewer lines is not the goal.
- Name what each change improved in concrete terms, such as "nesting 4 to 2" or "removed an unused option". If you can only say "cleaner", leave it as it was.
- Keep behavior exactly: the same results, errors, side effects and order, the same exported names and signatures, and no new import or dependency. Before you remove or merge something, find every caller and why it is there. If you spot a bug, name it in the summary instead of fixing it in this pass.
- If the pass changed anything, run the same tests again. Never delete, skip or loosen a test or an assertion to make a simplification pass; undo that simplification instead.
- If nothing truly gets simpler, change nothing. Either way, end the summary or report you write with one line: `Simplify pass:` and what changed, or `none`.
