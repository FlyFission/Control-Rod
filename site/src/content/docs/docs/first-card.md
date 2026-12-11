---
title: Your first card
description: Add a task, watch it move across the board, and accept it.
---

A card is one task. It moves left to right across the board, and stops for you where your [check-in setting](../check-ins/) says.

## Try a practice run first

On the board, press **Try a practice run**. It makes a tiny sample project and one card, then runs the whole loop in a few minutes with built-in scripts instead of real agents. It all stays on your Mac, in the sample project.

## Add a real card

1. In **Setup**, under **Repo folders**, add the folder that holds your git repositories.
2. On the board, pick a repo with the chip on the left of the prompt.
3. Type the task in one line and press **Enter**.

That's it. The card gets its own branch and its own copy of the repo, so your working checkout stays as it is.

## What happens next

| Column | What's going on |
| --- | --- |
| Ready | The plan is drafted. It starts on its own if your check-in settings allow. |
| Agent working | The author agent is building. |
| Being checked | A different agent checks the change and the test results. |
| Ready to accept | It passed. It's waiting for you, if you asked to sign off. |
| Accepted | Done. With pull requests on, a draft PR is open. |

A card that needs you is the only amber thing on the board.

:::note
Press `/` to jump to the prompt. Paste several lines to add one card for each.
:::

You can also add cards from a terminal: inside a repo, `controlrod "fix the login typo"`.
