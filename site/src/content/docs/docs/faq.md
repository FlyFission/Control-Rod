---
title: Common questions
description: Short answers to what people ask first.
---

## Is it free?

Yes. Control Rod is open source under the Apache 2.0 license. You use your own agent subscriptions, at their normal price.

## Does my code leave my machine?

Control Rod keeps its workspace data on your computer. What goes out:

- Your agents use their own providers, which may receive the task, relevant code, diffs and test results. Check each provider’s data-handling terms before sending confidential work.
- Update checks ask GitHub and the package registry whether there's something newer. `CONTROLROD_UPDATE_CHECK=0` turns them off.
- If you turn on pull requests for accepted work, that work goes to GitHub.

## Do I need API keys?

You use your agents' own sign-ins. Control Rod drives the command-line tools you're already signed in to.

## Why do I need two agents?

So no agent grades its own work. With one company's agents, you can run cards by signing an override that records it.

## Is it stable?

It's pre-alpha, built in the open. The [status page](https://github.com/FlyFission/Control-Rod/blob/main/docs/status.md) lists what works today and what's next.

## Windows or Linux?

Yes. Control Rod runs on [Ubuntu](../install-ubuntu/) 24.04 and 26.04, and on Windows 11 [through Ubuntu on WSL](../install-windows/). The card terminal runs on macOS and Linux.

## Who made it?

Control Rod is built by [FlyFission](https://github.com/FlyFission). It is not affiliated with Anthropic, OpenAI, Google, xAI or the makers of OpenCode.
