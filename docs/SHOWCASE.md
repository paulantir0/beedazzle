# Built-in mods

## Use the main BeeDazzle extension

Open Spotify’s Liked Songs or a playlist at [open.spotify.com](https://open.spotify.com/). In the BeeDazzle side panel, open the site menu and choose **Record room → Add**. The button appears in the playlist’s action bar. Each change has a separate switch. **Delete** removes it and **Undo last change** restores the previous state.

For a local Chrome build, unzip BeeDazzle-Chrome.zip. At `chrome://extensions`, enable Developer mode and choose **Load unpacked**. Select the extracted **beedazzle** folder containing manifest.json. Open **Details → Allow User Scripts** for changes that use JavaScript. The CSS-only Discord theme works without that setting. Use one copy of a given mod at a time.

## Use the desktop app

In **Your changes → Built-in mods**, choose **Desktop**. Set up the app if prompted, then add **Record room** to Spotify, **Liftoff** to Discord or **Next up** to Linear. The tabs and buttons reflect what this computer supports. The desktop changes require the app’s web frontend to be available and enabled in BeeDazzle. When a supported app is closed, the change can be saved for the next launch. The ordinary change switches, removal and Undo still apply.

For the local Linux build, extract the archive and run **BeeDazzle/BeeDazzle**. Quit an older copy first so that it does not take over the new window.

With **Chrome** selected, open the matching site in the active tab of the paired browser, then choose the change. The companion sends the packaged change to the existing extension. Wrong sites are refused. If necessary, use **Connect** in the extension and approve the code in the desktop app. Chrome and desktop saves are independent. Disabling one leaves the other as you set it.

The six site changes and three desktop versions share the same source files. They require no prompt, sign-in to the marketplace or AI credits. The site may still require its own account. No featured mod adds posts to your timeline, submits a follow confirmation or records your music.

## Optional standalone kit

Use **Start here.html** in an extracted kit to try the Garden theme and Like button offline, copy the exact Minecraft JVM option for this computer and see individual setup instructions. The browser changes and F8 work without the desktop build. Nothing here publishes a listing.

### Try the separate Studio extension

Open `chrome://extensions` in Chrome, enable Developer mode, choose **Load unpacked** and select the kit’s **Browser** folder. Pin **BeeDazzle • Studio** and switch on the change you want. The popup requests access to its one HTTPS origin. Both X changes use the same permission. Disable both to release it. If a site was already open, refresh it once. Use a single installation of each change to avoid duplicate controls.

| Change | Try it | Scope |
| --- | --- | --- |
| Pollinate | Like a post on X. The icon releases eleven bees on desktop or eight on small screens. They bank and fade with the pollen. The local guide has a test button. | No extra click, network request or sound. Unlike, disabled controls and reduced motion stay quiet. |
| Garden | Brush the ivy to scatter petals or startle a perched bird. Wind, butterflies and pollen stay in the margins, clear of video players. Reduced motion keeps the artwork still. Click **Show regions** to check up to four visible authors in one X tab, or **Stop** to cancel. Garden first tries About inside the page, which X blocks for signed-in visitors. | Only X’s English “Account based in” field supplies a region. Some accounts omit it. Follow and Unfollow use X’s real controls and confirmation flow. |
| Liftoff | Open Discord in Chrome. | Local SpaceX photograph across the server rail, channels, conversation and members. The theme changes only the current client. No Nitro subscription or bot. |
| Last light | Drag a timed event in Calendar Day or Week view. Escape cancels in Calendar. | Mountain photo, dark glass cards, a swaying drag preview and quarter-hour guide. Reduced motion skips sway. Calendar owns the real drop, validation, invitations and Undo. The estimate can differ around daylight saving time. All-day events, touch and resize handles stay native. |
| Next up | In Linear, open an issue list, deselect anything to skip and spin. | Equal odds for checked, rendered issue links. The winning link opens the original issue. No assignment or status changes. |
| Record room | From Spotify’s Liked Songs or a playlist, choose Record room. Walk with WASD, arrows or the on-screen controls, drag to look, pick a record and press Play. | Next crate scrolls the playlist to load more. The room uses real loaded covers and the native player. A stale or recycled row cannot play a different song. Escape leaves. |

The visual changes run locally and can be switched off independently. A real Like, Follow or other account action persists after switching off a theme. They operate on each site's rendered interface. Virtualized lists expose a subset of the data, and layout changes can require selector updates. The standalone extension registers packaged script files. The regular BeeDazzle extension uses its existing User Scripts permission for JS entries. Liftoff is CSS-only. The browser kit and desktop Discord entry use the same image.

## Gold & honey

Use a separate installation of **Minecraft Java Edition 26.1.2** with the official Minecraft Launcher. You need your own game. The kit contains no game files, credentials or mod loader. The JAR is a small, game-specific startup add-on. It cannot attach to an already running process.

1. Unzip the whole folder somewhere permanent. Open **Start here.html** locally and select Minecraft to copy the exact option. If needed, construct it by joining `-javaagent:` and the absolute path to `Minecraft/BeeDazzle-26.1.2.jar`. Avoid equals signs in the path. Use a simple path without spaces if the launcher rejects quotes.
2. Go to **Java Edition → Installations → New installation**. Select **release 26.1.2**. Under **More options**, append a space and the option to the existing JVM arguments. Keep the existing arguments. Save, select it and press Play.
3. Open a copy of a private single-player world. Press **F8** (or Fn+F8). Toggle Gold touch and Bee arrows. The world keeps these choices through restarts. They are independent per save path, seed and dimension.
4. Walk onto a block, make side contact or tap a block in reach with an empty main hand. Fire ordinary, tipped or spectral arrows. Both block and entity impacts produce twelve temporary, harmless bees. They leave after about 3.3 seconds at normal speed. At most three swarms are active at once. Existing arrows and projectiles from other sources are ignored.
5. To undo, select **Restore original blocks**. It stops gold touch and restores tracked positions still made of gold. Visit distant chunks to finish. Revisit other dimensions separately. Keep this installation until restoration is complete. To remove the add-on, use another installation or remove just its JVM option before moving the JAR.

Gold changes the actual world. Keep a backup. A mined block or later edit may be impossible to reconstruct, and manually placing gold at a recorded position looks the same as the original change. The undo journal holds up to 4,096 positions per dimension. Inventory blocks, fluids, unbreakable and technical blocks, and many non-solid shapes are excluded. Slabs, stairs, paths, carpets and farmland require clearance. Switching off Gold touch alone leaves existing gold in place. The integration stops in multiplayer or when the world is open to LAN. Bedrock, other game versions and third-party mod loaders are outside the tested configuration.

## Desktop controls

The app integration needs the shared desktop host in this checkout. Existing released copies can lack this adapter. Start the corresponding desktop build from this checkout. On Linux or Windows, the development entry point is `node desktop/host/host.mjs`. A second launch opens the already running copy, so verify which build is open. macOS uses the same shell through MacShell. In a connected private world, **Your changes → Minecraft: Java Edition** offers Apply, two live switches and Restore blocks.

The default game directory is `%APPDATA%\.minecraft` on Windows, `~/.minecraft` on Linux and `~/Library/Application Support/minecraft` on macOS. If the launcher installation has a custom game directory, set `BEEDAZZLE_MINECRAFT_HOME` to that directory when starting the desktop host. This is separate from the library directory used at compile time.

A fresh status file in `beedazzle/active.json` links the game and desktop. It contains a world hash, a time, counters and switch state. It expires after 4.5 seconds without an update. Settings and the undo journal live under `beedazzle/worlds/<hash>`. Keep that folder with the game directory. Moving a save changes its identity. The desktop writes only fixed options, without loading a world, reading a launcher account, opening debug ports or loading executable marketplace content.

## Build from the checkout

Use Node 24, a complete JDK 25 and a local official 26.1.2 client with its libraries. Set `BEEDAZZLE_JAVA_HOME` to the JDK root if the launcher's bundled environment lacks javac. Set `MINECRAFT_HOME` if the base game libraries are elsewhere. Run from the project root and choose a fresh output directory for each kit.

```sh
node mods/minecraft/addon/build.mjs dist/BeeDazzle-26.1.2.jar
node mods/scripts/kit.mjs dist/Studio dist/BeeDazzle-26.1.2.jar
```

For the extension and marketplace entries alone, run `node mods/scripts/pack.mjs dist/Catalog`. Read `extension/featured/index.mjs` for the shared catalog. Edit `extension/featured/<name>` and `mods/minecraft`, then rebuild. The builder embeds the AVIF photos in CSS and fingerprints the canonical files. Its only outputs are local files.

## Verify changes

```sh
npm ci --prefix server --ignore-scripts
node --test --test-concurrency=1 test/featured-*.test.mjs test/minecraft.test.mjs test/showcase.test.mjs test/hub-apps.test.mjs test/hub-extension.test.mjs test/linux-host.test.mjs test/mac-host.test.mjs test/windows-adapter.test.mjs
node mods/scripts/check-hub.mjs
node mods/scripts/browser-test.mjs
node mods/scripts/product-test.mjs
node test/featured-shell-ui.mjs
node mods/scripts/window-test.mjs
node mods/scripts/guide-test.mjs dist/Studio
```

The UI checks need Playwright with Chromium. `PLAYWRIGHT_PATH` may point to an existing Playwright module. The browser test first loads the unmodified release in a fresh profile with no site access. A separate profile uses fixture-only grants, with site requests fulfilled by local HTML. The window test runs the shared UI and real game command handler against a disposable directory. The main extension check loads the regular release in disposable Chromium, exercises the actual **Allow User Scripts** switch and checks each change before and after reload. The desktop window test uses the regular app shell and runtime. All automated interactions run against local samples.

For an in-game smoke test, use a fresh copy of a single-player world. Confirm that arrows are quiet and blocks stay unchanged initially. Enable both rules, hit a target block and a mob, and wait for the bees to disperse. Walk over a path or wood slab, then replace one affected block by hand. Relaunch and restore. Check that the path and slab recover their shapes and the manual edit remains. The Java driver in `mods/minecraft/addon/test/Trial.java` is for a disposable, marked integration world only. It is excluded from the JAR.

## Marketplace handoff

Each **Hub** directory is a standalone source tree. Each **Drafts** JSON file is the local request body for the corresponding Hub entry. **catalog.json** lists the fingerprints and target scopes. The test server runs in memory on loopback. It creates one in-memory version per listing and retrieves the result. It compares fingerprints with the real installers and checks the approval step for each app using disposable targets. No live account is used.

For an illustrated kit, run `node mods/scripts/listings.mjs dist/Review`. It captures the browser changes using sample records, messages, issues and artwork, plus separate desktop layouts for Spotify, Discord and Linear. All browser requests are served from in-memory examples. Supply your own 1280 × 800 gameplay still as `dist/Review/Listing images/gold-and-honey.jpg`. Use JPEGs of at most 512 KiB. Check the media round trip with `node mods/scripts/check-hub.mjs dist/Review`. To include private evidence as well, put `Results.md`, `Desktop.png`, `F8.png`, `Linux.png` and `Windows.png` in `dist/Review/Checks`, then pass `dist/Review` as the last argument to `kit.mjs`. Only use screenshots approved for that purpose.

The four app entries are Record room for Spotify, Next up for Linear, Liftoff for Discord Desktop and Gold & honey for Minecraft Java. The last one contains just `minecraft.json`, a README and manifest. The updated desktop host validates the manifest, pinned files and active world before applying. The add-on is distributed separately, outside any Hub listing. Keep the test captures, game installation and JAR out of marketplace source folders.

The publishing form rebuilds the manifest and defaults to MIT even if the local draft includes another license. Choose **All rights reserved** on the final form to retain the packaged fingerprint, or select another license deliberately and verify the new fingerprint. Confirm redistribution permissions with the owner before publication. The Discord photo is the original project photograph. The mountain image is [Tobias Bjørkli’s photograph on Pexels](https://www.pexels.com/photo/scenic-photo-of-lake-near-mountains-1958782/). The software is independent of the depicted services and game publisher.
