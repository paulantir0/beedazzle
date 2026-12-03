# Connect your agent to BeeDazzle

Read [the shared-engine guide](SHARED-ENGINES.md) for generic Electron connections, native mappings and subscription-only automatic agents with no elapsed-time deadline.

Version 0.12 includes **Mac apps I enable with the side toggle** as an explicit connection scope. These native apps offer companion panels and Accessibility tools. Existing tokens keep their earlier scope. See [the side-toggle guide](SIDE-TOGGLE.md) for a no-agent test and exact capability boundaries. Direct frontend reconstruction remains available for Discord/Notion as described below.

To accept popup requests in a connected third-party agent, have it poll `next_request`, use the returned app and request, and call `complete_request`. Queued requests are pinned to that connection and app. MCP does not start an idle agent. The built-in Codex/Claude Code launcher can start from the popup automatically and has **no elapsed-time limit**.

1. Keep BeeDazzle.app in a stable location, preferably Applications, and open it.
2. Enable Discord and Notion once. Each installed app should show Connected.
3. Under **Connect any agent**, enter a name and click **Create & copy setup**.
4. Paste that setup into your agent and have it add the local MCP server. Restart/reconnect its MCP client if needed. Tell it: **“Use BeeDazzle to list my apps, then rebuild Discord’s channel navigation as a compact command palette and save it across restarts.”**

The connection works without the built-in Codex/Claude quick-request launcher. It stays valid across BeeDazzle restarts. Create one named connection per agent; **Connected agents → Revoke** disables one without affecting the others.

## Connection formats

| Client capability | Use |
| --- | --- |
| Local stdio MCP | **Copy MCP JSON** supplies the bundled executable, stdio bridge and connection ID. Clients with another config format use the same command and arguments. The token stays in a private local file. |
| Local Streamable HTTP MCP | **Copy HTTP credentials** supplies `http://127.0.0.1:8798/agent/mcp` and its bearer Authorization header. Treat the copied token as a credential. |
| Agent with shell/process tools but no MCP | Use the copied command and arguments, adding `--call TOOL --arguments JSON`. Output is one JSON-RPC result. For example, call `list_apps` with `{}`, then `get_page` with `{"app":"discord"}`. |
| Hosted/cloud-only agent | Requires an authenticated relay that can reach this Mac. Its `localhost` is not your Mac. This build does not deploy a relay or expose the debugging port remotely. |

This is a provider-independent tool connection: the agent needs a supported transport or the ability to call the bridge. No model-specific license check or Claude/Codex dependency is imposed. Compatibility with every individual client is not claimed; the standard transports are integration-tested with the official MCP SDK.

## What can change

Both apps expose the same tools:

| Tools | Purpose |
| --- | --- |
| `list_apps`, `list_windows`, `focus_app` | Find the actual app and choose a window. |
| `get_page`, `query_page`, `screenshot_app` | Inspect the frontend and verify what changed. |
| `run_js` | Execute a JavaScript function body with an explicit return. Use `world: "main"` for application JS integration, or the default isolated world for DOM work. This is temporary. |
| `save_mod` | Persist arbitrary CSS/JS: layouts, new components, controls, shortcuts, local features and interaction behavior. `world: "main"` is supported here too. |
| `act` | Real clicks, text input, keys and scrolling. Perform account actions only when the user requests them. |
| `list_mods`, `toggle_mod`, `delete_mod`, `undo`, `restore_original` | Manage saved reconstructions and roll them back. |

Every app-scoped call requires `"app": "discord"` or `"app": "notion"`. Inspection, JavaScript, screenshots and interaction accept an optional `window_id` from `list_windows`. Saved patches apply across that app's windows. Notion and Discord have separate histories.

JavaScript reconstructions receive `onCleanup(fn)` and `storage.get(key, fallback)`, `storage.set(key, value)`, `storage.delete(key)`. Register cleanup for nodes, listeners, observers and modified behavior. Storage is scoped to that patch and app origin and persists independently of UI cleanup. Use a MutationObserver or app lifecycle hooks when the original frontend replaces nodes.

Changes may reconstruct the entire frontend; they cannot grant server permissions, unlock subscriptions or implement a server feature merely by changing the interface. Keep BeeDazzle running to restore patches on reopening. Undo restores saved UI code, not messages, document edits, purchases or other account actions.

## Quick acceptance test

Ask your connected agent to:

1. List both apps and inspect Discord.
2. Add a small local-only focus toggle, save its preference with mod storage, and persist the reconstruction.
3. Take a screenshot and verify the toggle works without sending messages.
4. Repeat with Notion.
5. Quit/reopen each app using its usual Dock icon. Verify the reconstruction and local preference return.
6. Undo each reconstruction and check the original interface returns.

The code and synthetic renderer tests cannot substitute for this test on the actual installed app versions and chosen agent.
