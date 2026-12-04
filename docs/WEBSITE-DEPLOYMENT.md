# Publish the simplified BeeDazzle website

This branch changes the homepage to the carousel followed by Mac and Chrome installation instructions. All other content, including the interactive bees, is under the top-right More link. It includes the companion-compatible Chrome extension so the download matches the new instructions. Safari setup states that its extension is not available yet.

The companion remains in PR #1. The complete 0.14.0 Mac and website build passed every check at commit `36a9ae78b6069c82d620d6d4b3ad7f8c25db06c3`:

https://github.com/paulantir0/beedazzle/actions/runs/47396046969

## Deploy from this branch

On the machine with access to the existing AWS Lightsail server:

```sh
git fetch origin
git checkout codex/website-simple-install
npm ci
gh run download 47396046969 --repo paulantir0/beedazzle --name BeeDazzle-macOS-download --dir web/public/download
node scripts/verify-macos-download.mjs
npm run deploy -- --web-only
```

The existing script uses `ubuntu@tamperagent.com` and `~/.ssh/tamperagent_lightsail`; override these with `TA_HOST` and `TA_KEY` if needed. Do not commit the private key. The script builds the website and publishes to `/opt/tamperagent/web`, preserving the API deployment. It now refuses to publish unless the Mac ZIP matches its release manifest, so a source-only build cannot silently remove the download.

The Actions artifacts expire on 18 December 2026. If they are unavailable, rerun the companion workflow at that exact commit, obtain the new successful run's ID, and download its `BeeDazzle-macOS-download` artifact. Do not substitute an older app build. The `BeeDazzle-website` artifact on the linked companion run is also a complete prebuilt bundle containing these website sources, the matching extension, and the Mac download. The website-only workflow artifact omits the Mac package and is for preview, not direct production deployment.

## Release status to preserve

- The Mac package is an Apple Silicon development preview, ad-hoc signed and not notarized. The installation page discloses this. Developer ID signing and notarization are still needed for a normal public release.
- Pop-up fallback has been disabled. Minecraft's CEF renderer is detected, but actual in-launcher decoration, resize, persistence and Undo have not been verified on a real launcher.
- Arbitrary native Cocoa/SwiftUI restyling is still under development. This website must not advertise universal native styling or Safari support.

## Check after deployment

Open `/`, `/more`, `/?browser=chrome#extension` and `/?browser=safari#extension`. The homepage should contain only the carousel and installation content below the header. Download both ZIPs and check the Mac ZIP against `/download/macos-release.json`. Confirm `/more` retains the bees and documentation, then test the Chrome install steps with the matching Mac preview.
