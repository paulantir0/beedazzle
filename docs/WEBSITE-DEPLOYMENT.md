# Publish the simplified BeeDazzle website

This branch changes the homepage to the carousel followed by Mac and Chrome installation instructions. All other content, including the interactive bees, is under the top-right More link. It includes the companion-compatible Chrome extension so the download matches the new instructions. Safari setup states that its extension is not available yet.

The companion source from PR #1 is included so every deployment can build its own matching 0.14.0 Mac preview. The original preview passed every check at commit `36a9ae78b6069c82d620d6d4b3ad7f8c25db06c3`:

https://github.com/paulantir0/beedazzle/actions/runs/47396046969

## Deploy with GitHub Actions

Merge the reviewed changes into `main`, then open **Actions → Deploy → Run workflow**, keep the branch on `main` and choose **website**. Or run:

```sh
gh workflow run deploy.yml --repo paulantir0/beedazzle --ref main -f part=website
```

The workflow builds and verifies the Apple Silicon Mac preview from the same commit, runs the extension/server and website tests, stages the download and checks its SHA-256 manifest, then builds and publishes the site. It uses the existing production AWS role and restricted SSH key; no local server login is needed. The runner's temporary SSH firewall allowance is closed after deployment. The final checks compare both live ZIP downloads and the Mac manifest byte-for-byte with the build.

Choose **api** only for a server deployment; it skips the Mac build. **everything** publishes both. Only `main` may use the production environment.

## Deploy manually

On the machine with access to the existing AWS Lightsail server:

```sh
git fetch origin
git checkout main
npm ci
gh run download 47396046969 --repo paulantir0/beedazzle --name BeeDazzle-macOS-download --dir web/public/download
node scripts/verify-macos-download.mjs
npm run deploy -- --web-only
```

The existing script uses `ubuntu@tamperagent.com` and `~/.ssh/tamperagent_lightsail`; override these with `TA_HOST` and `TA_KEY` if needed. Do not commit the private key. The script builds the website and publishes to `/opt/tamperagent/web`, preserving the API deployment. It now refuses to publish unless the Mac ZIP matches its release manifest, so a source-only build cannot silently remove the download.

The linked original Mac artifact expires on 18 December 2026. Use a new successful Companion preview run for a newer app revision and substitute its run ID above. The GitHub Deploy workflow builds a fresh artifact every time and has no dependency on this expiry. The website-only workflow artifact omits the Mac package and is for preview, not direct production deployment.

## Release status to preserve

- The Mac package is an Apple Silicon development preview, ad-hoc signed and not notarized. The installation page discloses this. Developer ID signing and notarization are still needed for a normal public release.
- Pop-up fallback has been disabled. Minecraft's CEF renderer is detected, but actual in-launcher decoration, resize, persistence and Undo have not been verified on a real launcher.
- Arbitrary native Cocoa/SwiftUI restyling is still under development. This website must not advertise universal native styling or Safari support.

## Check after deployment

Open `/`, `/more`, `/?browser=chrome#extension` and `/?browser=safari#extension`. The homepage should contain only the carousel and installation content below the header. Download both ZIPs and check the Mac ZIP against `/download/macos-release.json`. Confirm `/more` retains the bees and documentation, then test the Chrome install steps with the matching Mac preview.
