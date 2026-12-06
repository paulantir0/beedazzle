# Publish the BeeDazzle website

The homepage is the full BeeDazzle page with the interactive bees, hero, agents, and documentation that previously appeared under More. `/more` still opens the same page. The shared setup section includes the Mac preview, the Linux and Windows downloads (with their `install-linux.sh` and `install-windows.ps1` one-liners) and the companion-compatible Chrome extension. Safari setup states that its extension is not available yet.

The companion source from PR #1 is included so every deployment can build its own matching 0.14.0 Mac preview. The original preview passed every check at commit `36a9ae78b6069c82d620d6d4b3ad7f8c25db06c3`:

https://github.com/paulantir0/beedazzle/actions/runs/47396046969

## Deploy with GitHub Actions

Merge the reviewed changes into `main`, then open **Actions → Deploy → Run workflow**, keep the branch on `main` and choose **website**. Or run:

```sh
gh workflow run deploy.yml --repo paulantir0/beedazzle --ref main -f part=website
```

The workflow builds and verifies the Apple Silicon Mac preview, the Linux x64 tarball (on `ubuntu-22.04`) and the Windows x64 zip (on `windows-2022`) from the same commit, installs and smoke-tests the Linux and Windows builds, runs the extension/server and website tests, stages the download and checks its SHA-256 manifest, then builds and publishes the site. It uses the existing production AWS role and restricted SSH key; no local server login is needed. The runner's temporary SSH firewall allowance is closed after deployment. The final checks compare the live manifests, every download and both new installer scripts byte-for-byte with the build, and check that `install-windows.ps1` is served as `text/plain; charset=utf-8` (Windows PowerShell 5.1's `irm` needs a text type).

Choose **api** only for a server deployment; it skips the app builds. **everything** publishes both. Only `main` may use the production environment.

## Deploy manually

On the machine with access to the existing AWS Lightsail server:

```sh
git fetch origin
git checkout main
npm ci
gh run download 47396046969 --repo paulantir0/beedazzle --name BeeDazzle-macOS-download --dir web/public/download
npm run build:linux && node scripts/stage-linux-download.mjs
npm run build:windows && node scripts/stage-windows-download.mjs
node scripts/verify-macos-download.mjs
npm run deploy -- --web-only
```

The existing script uses `ubuntu@tamperagent.com` and `~/.ssh/tamperagent_lightsail`; override these with `TA_HOST` and `TA_KEY` if needed. Do not commit the private key. The script builds the website and publishes to `/opt/tamperagent/web`, preserving the API deployment. It refuses to publish unless the Mac, Linux and Windows downloads match their release manifests and the companion's version, so a source-only build cannot silently remove a download. The Linux and Windows builds run on any OS after `npm ci` (Node reads the pinned official Electron 45.6.1 zips, cached in `dist/cache`, and writes the bundles itself; the Windows build sets BeeDazzle.exe's icon and version information with `resedit`); a Companion preview run's `BeeDazzle-linux-download` and `BeeDazzle-windows-download` artifacts work too.

The linked original Mac artifact expires on 18 December 2026. Use a new successful Companion preview run for a newer app revision and substitute its run ID above. The GitHub Deploy workflow builds a fresh artifact every time and has no dependency on this expiry. The website-only workflow artifact omits the Mac package and is for preview, not direct production deployment.

## Release status to preserve

- The Mac package is an Apple Silicon development preview, ad-hoc signed and not notarized. macOS blocks its first opening. The installation page labels the download as a preview and shows Apple's app-specific **System Settings → Privacy & Security → Open Anyway** steps. This is a user-approved exception, not notarization. Developer ID signing and notarization require an Apple Developer Program membership and are still needed for a public release that opens normally. Do not label the manifest `notarized: true` until the app has passed Apple's notary service and Gatekeeper assessment.
- Pop-up fallback has been disabled. Minecraft's CEF renderer is detected, but actual in-launcher decoration, resize, persistence and Undo have not been verified on a real launcher.
- Arbitrary native Cocoa/SwiftUI restyling is still under development. This website must not advertise universal native styling or Safari support.

## Check after deployment

Open `/`, `/more`, `/?browser=chrome#extension` and `/?browser=safari#extension`. The homepage should open with the BeeDazzle hero and interactive bees. Setup links should scroll to the setup section; `?browser=safari` shows the Chrome steps with "No Safari yet". Download both ZIPs and check the Mac ZIP against `/download/macos-release.json`, then test the Chrome install steps with the matching Mac preview.
