# BeeDazzle

Change any website or desktop app by asking your AI agent. Changes stay until you turn them off.

![The BeeDazzle homepage, with before-and-after cards of Discord, Spotify and Google Calendar](docs/screenshots/landing.png)

## Install

You need [Claude Code](https://claude.com/claude-code) or [Codex](https://chatgpt.com/codex/), signed in. No API key.

1. **Get the app.** [Download it](https://beedazzle.app/docs), or use a terminal:

   | Computer | Command |
   |---|---|
   | macOS 13+, Apple Silicon | `curl -fsSL https://beedazzle.app/install-macos.sh \| bash -s -- --allow-unnotarized` |
   | Linux, x64 | `curl -fsSL https://beedazzle.app/install-linux.sh \| bash` |
   | Windows 10/11, x64 (PowerShell) | `irm https://beedazzle.app/install-windows.ps1 \| iex` |

2. **Add the [Chrome extension](https://chromewebstore.google.com/detail/beedazzle/jmoopafffmkmfelghfnokdpeinhifgba)** to change websites. Keep the app open and it connects by itself. On a Mac, the app can also [change Safari and Chrome without it](desktop/README.md#safari-and-chrome).

The Mac app isn't notarized yet and the Windows app isn't code-signed, so your computer may warn you.

## Use it

- **On a website:** press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd>, or click the bee in Chrome.
- **In an app:** pick it in the BeeDazzle window, or click the floating bee.

Type or dictate what you want, like "make this page dark". **Undo** goes back one step, and every change has its own switch.

| The app | The menu on a website |
|---|---|
| ![The BeeDazzle window, with each app's changes and their switches](docs/screenshots/window.png) | ![The menu over a page, with a request and the site's changes](docs/screenshots/menu.png) |

## What it can change

| | macOS | Linux | Windows |
|---|:-:|:-:|:-:|
| Websites | ✓ | ✓ | ✓ |
| Apps built on web technology: Discord, Slack, VS Code, Obsidian, Spotify… | ✓ | ✓ | ✓ |
| Native apps, like Calculator and Notepad | Built-in controls only | – | ✓ |

Apps on disk are never modified. Web-based apps reopen once so BeeDazzle can connect to them, on your computer only.

## Mods

[beedazzle.app/mods](https://beedazzle.app/mods) has changes other people share. You can read a mod's code, install it, remix it or suggest a change. Some [come with the app](docs/SHOWCASE.md), like a 3D record store for Spotify and a SpaceX theme for Discord.

## Account (optional)

Sign in at [beedazzle.app](https://beedazzle.app) for:

- **Other agents:** Gemini CLI, Cursor, Claude.ai, ChatGPT or anything that speaks MCP, at `https://api.beedazzle.app/mcp`
- **BeeDazzle AI:** Claude and GPT models without your own agent ([pricing](https://beedazzle.app/pricing))
- **Agent servers:** small Linux servers your agent can set up and run things on
- **Dictation**, sharing mods, and a log of everything your agents did

## How it works

```
 Claude Code / Codex ──▶ BeeDazzle app ──▶ your desktop apps
                              │
                              └──▶ Chrome extension ──▶ your tabs

 Any other agent ──▶ api.beedazzle.app ──▶ Chrome extension ──▶ your tabs
```

A change is CSS or JavaScript saved for one site or app, and run each time it opens.

## Develop

Node 24.

```sh
npm install && npm --prefix server install && npm --prefix web install
npm test                       # the app, the extension and the server
npm --prefix web run dev:mock  # the website on demo data
npm run dev:window             # the app's window on demo data
npm --prefix server run dev    # the API
```

| Folder | What's in it |
|---|---|
| `extension/` | Chrome extension |
| `desktop/` | The app: shared code, the Linux and Windows shell (`host/`), the Mac app (`*.swift`) |
| `server/` | API: accounts, MCP, marketplace, BeeDazzle AI, agent servers |
| `web/` | Website and dashboard |
| `mods/` | Minecraft add-on, calculator demo and the mods' test kit |
| `launcher/`, `bridge/` | Run your agent for each message; a local bridge for development |
| `ops/`, `scripts/`, `store/`, `test/` | Deploys, builds, the Chrome Web Store listing, tests |

More: [builds and releases](docs/DEVELOPMENT.md) · [API](docs/API.md) · [security](docs/SECURITY.md) · [analytics, and how to turn them off](docs/ANALYTICS.md) · [Mac app](desktop/README.md) · [Linux and Windows app](desktop/host/PLATFORMS.md) · [connecting an agent](desktop/CONNECTING.md)

## License

The code is [MIT](LICENSE). That doesn't cover the BeeDazzle name, logo and bee-cat art, or photos, fonts and other files from third parties, which keep their own terms.

## Credits

Design and bee-cat by [di4rm4d4](https://github.com/di4rm4d4). Type: Fraunces and Inter (OFL). Design passes used [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (CC BY 4.0), Anthropic's [frontend-design](https://github.com/anthropics/skills), Vercel's [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines) and [apple-hig-skills](https://github.com/raintree-technology/apple-hig-skills). An earlier homepage was inspired by Joel Califa's [Swarm](https://github.com/califa/swarm-site).
