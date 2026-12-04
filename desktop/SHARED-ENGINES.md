> **0.14.0 update:** Auxiliary windows are disabled for all user requests and connected agents. Legacy saved designs are archived, not displayed. Electron and supported CEF frontends use the original app window. The older overlay description below is retained as historical implementation context; it is not an available user feature. See [4 December changes](../docs/CHANGES-2026-12-04.md).

# Shared engines and agent-generated mappings · 0.13

**0.13.2:** Side-toggle requests must change the original app window. They use native controls/appearance settings where exposed and cannot call `save_panel` or `save_surface`. Arbitrary Cocoa/SwiftUI styling is not supported. The overlay engine described below remains an explicit preview capability through external MCP clients, outside a claimed side-toggle request; it is not a native-window rewrite. Accessibility is checked before dispatch.

BeeDazzle now detects runtime capabilities instead of requiring a hand-written integration for every app. The agent inspects the app, generates named control bindings, validates them without clicking, and saves them for later use.

## Try an unfamiliar app

1. Quit the older BeeDazzle and open 0.13. Switch to an ordinary Mac app and click its yellow side tab.
2. For an Electron app, **Enable & reopen** connects the shared frontend engine. For a native app, **Enable for this app** enables Accessibility and companion panels. Grant Accessibility through **Allow app controls…** when needed.
3. Select your locally signed-in Codex or Claude Code subscription. Type: **“Inspect this app. Add a small panel with shortcuts to two existing controls you can verify. Generate and save reusable mappings, check them without performing actions, and wire the buttons to those mappings. Don’t edit documents or send messages.”**
4. The agent should call `discover_app`, inspect, read `get_mapping`, then `save_mapping`. It should report any unavailable controls instead of inventing a selector. It can save panel UI using `BeeDazzle.run(key)` for a clicked control and `BeeDazzle.read(key)` for a read-only value.
5. Use a mapped button, close/reopen the target app, and try it again. Mappings resolve the current control rather than reusing the old process’s element IDs. If the app version changes, the agent must run `verify_mapping` before mapped actions work again.

For direct layout changes in an unfamiliar Electron app, ask: **“Inspect this app’s frontend, turn the sidebar into compact top navigation, preserve its existing controls, and save the reconstruction.”** This uses the same DOM engine as Discord/Notion, with no app-specific domain list. An app that disables its debugging endpoint remains unavailable to that engine; Accessibility/panels may still work.

## Engine selection

| Engine | Detects/uses | Can do | Boundary |
| --- | --- | --- | --- |
| DOM | Electron framework in the selected bundle plus a verified local renderer endpoint | Read DOM, CSS/JS reconstruction, main-world integration, screenshots, input, persistent mods and DOM mappings | User explicitly enables/reopens the app. Uses the owning process and its captured frontend scope. No binary patching or security switches. |
| Accessibility | macOS AX controls in the enabled bundle’s current process | Inspect native UI; map labels/identifiers, actions and editable values; run named controls | Requires macOS permission. Missing, protected, disabled, ambiguous or incompletely inspected controls fail closed. |
| Native reconstruction | Verified Accessibility region plus a borderless WebKit surface | Rebuild a region over the app window; live reads/actions through mappings; persistence, Escape and Undo | Does not rewrite native views; missing/ambiguous regions leave the original visible. See [native reconstruction](NATIVE-RECONSTRUCTION.md). |
| Companion panel | BeeDazzle’s separate WebKit panel associated with an enabled app | Persistent local HTML/CSS/JS UI, storage, read bindings and user-clicked mapped actions | Additional UI, not arbitrary rewriting of Cocoa/SwiftUI internals. No network access or file navigation from the panel. |

Native WebKit apps can use the Accessibility/reconstruction/panel engines where controls are exposed. This release does not inject into arbitrary third-party WKWebViews. Unknown frameworks, games and custom-drawn canvases may expose little or no usable control structure. A shared engine removes the app-name whitelist; it cannot guarantee every possible change in every application.

## Mapping lifecycle

Mappings live in the existing private `state.json`, scoped to a bundle/app. They contain declarative locators and operations, not executable source, permanent AX handles or screen coordinates. There are 20 undo revisions. Saves use an expected version to prevent concurrent agents overwriting each other.

An illustrative binding looks like this; the agent must derive the actual attributes from the app:

```json
{
  "schema": 1,
  "bindings": [
    {
      "key": "open_search",
      "engine": "accessibility",
      "scope": "window",
      "operation": "press",
      "locator": {"role": "AXButton", "identifier": "observed-search-identifier"},
      "action": "AXPress"
    }
  ]
}
```

Accessibility locators accept exact `identifier`, `role`, `title`, `description` and an optional `ancestor` with the same attributes. Scope is `window` (default) or `menu`. DOM locators use `{"selector":"an observed unique selector"}`. Operations are `read`, accessibility `press`/`set_value`, or DOM `click`/`type`.

`save_mapping` verifies each binding against the current UI without executing it. `run_mapping` resolves again, checks app identity/version, then invokes the configured operation. `read_mapping` rejects action bindings. No automatic fallback selector, first-match click or coordinate guess is used. A failed validation is visible and prevents execution. `undo_mapping` restores a prior definition and requires revalidation.

App version/build, bundle path, runtime and renderer scope form a fingerprint. Process IDs are checked during each operation but are not part of the persistent fingerprint, so a normal restart can reuse a mapping. An update or changed frontend scope requires read-only `verify_mapping`. Changed layouts with the same version are still checked on every call through unique live resolution. The agent repairs a failed locator only after inspecting again.

## Renderer discovery

The native host identifies bundle IDs and Electron framework presence. The shared launch lifecycle gracefully reopens the real bundle with a loopback debugging port and normal profile. Listener ownership is checked before reading any target list. The initial scope captures the app process’s current HTTPS/loopback/custom origins and its own bundle resource directory, excluding recognized authentication routes. Later navigation outside that scope is blocked. Automatic restarts retain the scope; an explicit frontend reconnect recaptures it. File URLs outside the app’s resources are rejected.

The original Discord/Notion domain adapters remain compatible. New app targets use `mac:<bundleID>` and require an agent connection with the explicit Mac apps scope. Existing two-app tokens gain no additional app access. Turning off an app disables its renderer connection, native tools and panels while keeping saved definitions.

## Subscription use and indefinite agent runs

BeeDazzle’s automatic launcher uses the installed CLI and its local subscription sign-in:

- Codex must report **Logged in using ChatGPT**. API-key login is rejected. Child runs ignore inherited Codex provider configuration, force ChatGPT login and retain the existing auth location. Use a current CLI supporting `--ignore-user-config`.
- Claude Code must report a **claude.ai** first-party login. API-key/helper, third-party-provider and environment OAuth-token modes are rejected for the automatic launcher. Child settings force the Claude login method and omit user/project settings and hooks.
- Inherited OpenAI/Anthropic API credentials and alternate provider environment switches are removed from the child environment. No BeeDazzle model account, API key or automatic paid-API fallback is used.

There is **no elapsed-time limit on an agent run**. It ends when the agent finishes, fails, reaches its provider’s own limits, or the user presses **Stop** or quits BeeDazzle. Short individual transport/tool timeouts still detect a disconnected or unresponsive app; they do not impose a deadline on the overall task. Provider quotas and account-level extra-usage settings remain the provider’s responsibility.

Other MCP-connected agents remain supported. They run in their own process/account with their own model and billing configuration; BeeDazzle cannot enforce the billing choice of an externally managed client. They must actively watch `next_request` to receive popup requests. No elapsed queue expiry is imposed, but pending requests are not preserved when BeeDazzle restarts.

## Verification

Offline checks exercise mapping validation without actions, fresh handles after restart, version drift, ambiguity, protected/disabled controls, persistence, failed writes, Undo, app scope and generic renderer lifecycle. Native fixture checks detect a previously unknown Electron bundle. CI exercises a third, unfamiliar web origin through the same renderer engine, live DOM mapping actions, duplicate matches and version revalidation; the real companion MCP test exercises native mappings and the panel bridge using a synthetic host.

Native compilation, synthetic fixtures and protocol tests do not establish compatibility with every installed app. Live Accessibility interaction, floating-panel behavior and a complete local subscription agent roundtrip still require hands-on Mac acceptance testing. The downloadable app remains an ad-hoc-signed preview.
