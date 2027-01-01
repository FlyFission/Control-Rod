# Optimize my setup

In the desktop app, sign in as the person who set up Control Rod. Open **Setup → Optimize my setup**. No terminal or source checkout is needed for the app flow.

1. Check the detected computer. Switch between **Fast replies**, **Balanced** and **Long context**. The fit estimate is independent of what you already have running.
2. Choose an available model. If none is listed, open the LM Studio walkthrough. Use a trusted server, load a model, turn on its local server and choose **Scan again**. You control downloads and model licenses.
3. Choose **Test model** to send two synthetic requests. Only a passing test enables **Save connection**. First-text delay and repeated generation rate reflect that test. Missing usage data gives no rate.
4. Pick a saved connection to send a question. You can return through **Chat → Assistants → Ask a saved model**. Each request sends just the text you type to the selected model. Regular Chat, its history, project files, subscription defaults and agent assignments stay separate.
5. Select **Forget** and confirm to remove a connection. Saved connections persist across restarts in the installation data directory. The setup service saves device identity and model ID, with no questions or replies in the settings file.

The scan only checks loopback ports 8000, 8080 and 1234. It uses the machine running Control Rod. Open **Advanced** to compare hardware reports or enter memory manually. Each computer gets its own estimate. A remote model list cannot reveal the device's RAM.

**Find my Tailscale devices** reads local Tailscale status only when requested. Select a device to contact its existing HTTPS service. This requires a configured tailnet with MagicDNS, certificate verification and an access-restricted endpoint on port 443 serving the OpenAI-compatible paths. The app never turns on network sharing. A model server can forward prompts even on loopback. Use only servers you control and trust. Check the [private network requirements](#check-another-computer-privately).

Testing a model won't authorize real prompts. Confirm saving, then choose the named recipient when sending. Saved connections are limited to six. If the device changes or goes away, refresh the list and test it again. The app won't substitute another computer. An emergency stop interrupts work but cannot recall transmitted text.

## Optional developer tools

The command-line pilot has separate settings. Its local setup command writes a new Chat configuration file only on confirmation. The app uses separate saved connections and does not overwrite that file.

For the guided check, run this in the Control Rod source folder using Node 22.23.4 or newer. No packages to install.

```sh
node tools/rig-lab/run.mjs setup
```

1. Check the detected hardware. Choose a priority. The shortlist is a starting point. It does not download weights or start a server.
2. Choose **Local** for an existing OpenAI-compatible server on this computer. Confirm its port and choose a loaded chat model. Try the optional four synthetic prompts before saving. A failed test stops setup.
3. Type **LOCAL** only if this service keeps requests on this device. The wizard writes a new `chat.json` with just `server` and `model` in `CONTROLROD_HOME` (default `~/.controlrod`). A pre-existing file or symlink is left alone. Restart Control Rod and select **On this computer** in Chat. Other signed-in assistants remain available. Environment overrides still win. To undo, move the newly created file aside and restart.

For WSL, run in the environment where Control Rod runs. A Windows server may be unreachable on WSL loopback. Use an in-environment server if necessary. Keep your checkout on each machine. Neither app data nor repositories need to be shared.

## Compare computers

```sh
node tools/rig-lab/run.mjs inventory --save
```

Run once per computer. This creates `controlrod-hardware.json` in the home folder without replacing an existing file. Keep it private. It includes CPU, RAM, accelerator information, link speeds where available and runtime presence hints. Transfer the files yourself, renaming them as needed. Select them together in Setup. The guide uses hardware fields only. Presence of a binary on PATH does not verify its product, version or readiness. For example, `ft` alone does not identify FreeToken. A WSL guest may see different resources than its host.

For all candidates or your own research, run the CLI without `--save`.

```sh
node tools/rig-lab/run.mjs inventory --goal context
node tools/rig-lab/run.mjs setup --catalog /path/to/research.json
```

Use [catalog.json](catalog.json) as a template. A custom catalog replaces the CLI sample. Version 1 accepts up to 512 entries in 512 KiB. Use decimal GB for weight files, the native token limit for maxContext, and KiB per token for the KV cache. For full FP16 attention, multiply layers × KV heads × head width × 4 bytes and divide by 1024. For hybrid architectures check actual cache layout and use an upper estimate. Source and architecture identify Hugging Face repositories. Verify exact revisions, sizes, context configuration, model terms and runtime support before loading. There is no automatic network lookup, license clearance or quality ranking.

The estimate budgets one session, reserves RAM and VRAM, adds runtime workspace and halves context until weights plus cache fit. Fast favors smaller files, balanced favors larger files at the target length and long context favors the largest estimated window. GPU, host RAM and Apple unified memory are separate placements. No pooling. Host RAM may mean CPU execution or partial GPU offload. GPU detection is limited to NVIDIA and Apple silicon. Other systems get conservative CPU estimates. Capacity estimates cannot predict token rates, available disk, memory pressure or recall.

## Check another computer privately

Choose **Tailscale** in the wizard to read local Tailscale status. This step is optional. Only type a name for a device and service you control. The wizard asks just that device for its model list and never saves it as a Chat destination. Discovery cannot determine the other computer's hardware or whether a server forwards requests.

The pilot requires an already configured, access-restricted [Tailscale Serve](https://tailscale.com/kb/1312/serve) HTTPS service at the device root, with MagicDNS and a valid certificate. Do not expose an unauthenticated model server publicly. Verify tailnet access rules and review every route the service exposes. No service, firewall, ACL, certificate or pairing changes are made here.

```sh
node tools/rig-lab/run.mjs models --peer studio --allow-test studio
```

The CLI requires a matching explicit name for this invocation. It checks same-account, unshared, untagged online devices, binds the stable ID, DNS name and tailnet IPv4 and rechecks before requests. Local traffic goes to 127.0.0.1 only. No redirects, credentials, environment proxy, automatic peer selection or alternate provider. Cancel with Ctrl+C or revoke access in Tailscale. A request already delivered cannot be recalled. No LAN sweep or remote shell. Use direct endpoints you trust. Control Rod cannot verify an upstream's own routing, storage or logging.

## Measure before changing a default

Start the runtime yourself. List models, then substitute an exact served ID. Change the label and output file for each run. Use private files outside the checkout, with public-safe labels and model aliases. Shell examples use a POSIX shell. In Windows PowerShell 5.1 pipe JSON to `Set-Content -Encoding utf8` instead of redirection.

```sh
node tools/rig-lab/run.mjs models --port 8000
node tools/rig-lab/run.mjs bench --port 8000 --model MODEL_ID --label omlx --contexts 512,4096 --repeats 3 > "$HOME/omlx.json"
node tools/rig-lab/run.mjs bench --port 8080 --model MODEL_ID --label metal --contexts 512,4096 --repeats 3 > "$HOME/metal.json"
node tools/rig-lab/run.mjs compare "$HOME/omlx.json" "$HOME/metal.json"
```

For a remote synthetic test only, replace the port option with `--peer NAME --allow-test NAME`. This explicitly sends the selected model ID and synthetic workload to that peer. No user conversations or source code. For parallel sessions repeat both runs with `--parallel 2`. Start small. Budget for the prompt plus template and 128 output tokens per slot. Stop on memory pressure. Reset server caches between trials, alternate order and repeat. Record runtime build, model digest, quantization, template, cache policy, power settings and GPU offload independently. Labels do not configure engines.

| Work package | Exercise and decision |
| --- | --- |
| 1. Inventory | Check each machine independently, including WSL. Confirm RAM, VRAM, actual runtime versions and network path. |
| 2. Apple silicon | Keep [oMLX](https://github.com/jundot/omlx) available. Compare with [llama.cpp Metal](https://github.com/ggml-org/llama.cpp/tree/master/tools/server) using the same model family and comparable quantization. A format change compares full stacks. |
| 3. NVIDIA | Compare the current FreeToken endpoint if it exposes the required API, llama.cpp CUDA and [ik_llama.cpp](https://github.com/ikawrakow/ik_llama.cpp) separately. Use the same GGUF, template and offload where supported. Skip unsupported interfaces. Record partial offload and peak GPU memory. |
| 4. Prefill helper | Run `node tools/rig-lab/run.mjs helper-check` on the proposed NVIDIA helper. Follow the [upstream helper checks](https://github.com/jundot/omlx/blob/main/apps/omlx-cuda-helper/README.md) before any pairing. Compare the same oMLX port with acceleration off and on, using distinct labels. Inspect helper logs for participation and first-text times on fresh long prefixes. |
| 5. Optional gateways | Run the isolated exercise below. Do not use a proxy as a local-only Chat seat. |
| 6. Permission | Check the named peer, stop or revoke it and repeat. A missing device, certificate or permission must stop that request. Live ACL and TLS checks are still required on the intended network. |

The helper screen covers a narrow GeForce Docker example for Qwen3.8 27B **8-bit**, separate from the catalog's 4-bit file. Windows/WSL is experimental. Pairing uses LAN HTTP and the helper may receive model files and prompt computation. Use a trusted, isolated network with synthetic data only. Never enable automatic pairing from discovery. A 2.5 Gb/s link does not establish a benefit. Check actual throughput, logs and disk use, then disable acceleration and unpair before returning to local-only Chat.

### Reading results

The synthetic workload copies a fixed answer after a reusable prefix. It tests delivery and prefix reuse. It does not test retrieval from the start of a document. Targets are approximate, actual counts come from server usage. A first request may already be warm. First visible text includes client and transport overhead. Repeated decode rate is an estimate from generated tokens and streamed timing, including any reasoning. Missing usage or coalesced output can leave measurements unavailable.

The benchmark exits nonzero for a failed sample and stops increasing context. Each report contains timing, counts, identity label, workload digest and error categories only, without replies. The comparison shows first and repeated measurements separately. It withholds winners for fewer than three repeats, materially different prompt sizes, missing metrics, ties or fewer than two complete runs. Match actual model and environment yourself. Use a task-specific recall and quality test before raising context or changing the runtime.

## Gateway exercise and evidence

Run only with trusted, independently verified executables in an isolated test environment. Neither gateway ships with Control Rod. Two disposable loopback backends advertise the same underlying ID. The test checks each selected alias, request counts and streamed identity, then stops A and checks that B still works without receiving A's work. The LiteLLM process has a fresh temporary admin key. No user gateway configuration is loaded. External runtimes have their own network behavior. This exercise does not certify them for offline use.

```sh
node tools/rig-lab/gateways.mjs llama-swap /path/to/llama-swap
node tools/rig-lab/gateways.mjs litellm /path/to/litellm
node --test tools/rig-lab/*.test.mjs
```

| Local exercise | Observation |
| --- | --- |
| [llama-swap](https://github.com/mostlygeek/llama-swap) v287, MIT | Peer requests reached separate backends. Streams returned the backend ID instead of the alias. Identity check failed and the test exited nonzero. |
| [LiteLLM](https://github.com/BerriAI/litellm/blob/main/LICENSE) 1.116.0, MIT core with separately licensed enterprise code | Alias checks passed. Offline A failed and B remained usable. Tested with an ephemeral key only. Existing Chat has no gateway credential path. |
| llama.cpp b13885 Linux CPU, [Qwen2.5 0.5B Instruct Q4_0](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67) | Discovery and streaming worked. At target 512 all four replies failed exact matching. The 2048 step was skipped and the report earned no ranking. |

The CPU run used `--offline -ngl 0 -c 4096 -np 1 -t 4 --no-warmup` with a loopback alias, three repeats and one slot. Archive SHA-256 `8f9a337b5a83e8f018519db79dca2c10980569e0e622df1da090932753d0fd37`, model SHA-256 `7671c0c304e6ce5a7fc577bcb12aba01e2c155cc2efd29b2213c95b18edaf6ed`. No physical Mac, CUDA, WSL or tailnet performance has been established. The desktop guide is opt-in. No scan runs at install time.
