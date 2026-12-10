---
title: Common questions
description: Short answers to what people ask first.
---

## Is it free?

Yes. Control Rod is open source under the Apache 2.0 license. You use your own agent subscriptions, with no markup.

## Does my code leave my Mac?

Control Rod keeps its workspace data on your Mac and sends no telemetry. A few things do go out:

- Your agents talk to their own companies, as they always do.
- Update checks ask GitHub and the package registry whether there's something newer. `CONTROLROD_UPDATE_CHECK=0` turns them off.
- If you turn on pull requests for accepted work, that work goes to GitHub.

## Do I need API keys?

No. Control Rod drives the agent command-line tools you've already signed in to.

## Why do I need two agents?

So no agent grades its own work. With one, you can still run cards by signing an override that says the check isn't independent.

## Is it stable?

It's pre-alpha, built in the open. The [status page](https://github.com/FlyFission/Control-Rod/blob/main/docs/status.md) lists what works today and what doesn't yet.

## Windows or Linux?

Planned. On Linux you can run it from source today: see [Going deeper](../deeper/).

## Who made it?

Control Rod is built by [FlyFission](https://github.com/FlyFission). It is not affiliated with Anthropic, OpenAI, Google, xAI or the makers of OpenCode.
