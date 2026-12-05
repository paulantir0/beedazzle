# Mac downloads without the unverified-developer blocker

The 0.15.0 download published on 5 December 2026 is an ad-hoc-signed, unnotarized preview. A successful `codesign --verify` checks signature integrity; it does not mean Apple has approved a build. Its users must approve the specific app in **System Settings → Privacy & Security → Open Anyway → Open**. Changing the filename, ZIP format or download host does not provide notarization.

The production path is **Developer ID Application signing → Apple notarization → staple Apple's ticket → verify the packaged download**. Users can still see the normal first-opening confirmation for an internet download. This does not require the Mac App Store.

## Free opt-in installer

An alternative for users who trust the unnotarized preview is the optional Terminal installer linked from the download page:

```sh
curl --proto '=https' --proto-redir '=https' -fsSL https://beedazzle.app/install-macos.sh | bash -s -- --allow-unnotarized
```

This follows the per-app quarantine approach used by Megaphone. It does not create an Apple signature or notarization ticket. The flag explicitly permits removing only `com.apple.quarantine` from the new BeeDazzle bundle. It does not disable Gatekeeper globally, remove other extended attributes, or grant Accessibility permissions.

The installer validates the manifest, SHA-256, archive paths, app identity/version and code signature before touching an existing installation. It installs into `~/Applications`, keeps the previous app as a backup, and restores that backup if replacement fails. Users should quit BeeDazzle first. A checksum from the same publisher detects corruption; it is not independent malware verification. The normal browser download still needs Open Anyway.

For an already downloaded release, `--archive path.zip --manifest macos-release.json` uses local files. `--destination directory` chooses an installation folder, and `--no-open` skips launching. Package CI tests only temporary destinations and does not open the GUI.

## One-time account setup

1. Enroll in the [Apple Developer Program](https://developer.apple.com/programs/enroll/). Apple lists US$99 per year, with local pricing. A free Personal Team does not provide Developer ID distribution and notarization.
2. Create a **Developer ID Application** certificate for the account/team that owns BeeDazzle. Export that certificate with its private key as a password-protected `.p12` using Keychain Access. An Apple Development certificate is insufficient.
3. Create an Apple Account app-specific password for notarization and note the developer Team ID.
4. In the repository's **production** GitHub environment, configure these encrypted secrets:

| Secret | Value |
| --- | --- |
| `MACOS_CERTIFICATE_P12_BASE64` | Base64 encoding of the exported certificate and private key |
| `MACOS_CERTIFICATE_PASSWORD` | Password protecting that export |
| `APPLE_ID` | Apple Account used for notarization |
| `APPLE_APP_SPECIFIC_PASSWORD` | Its app-specific password |
| `APPLE_TEAM_ID` | Developer Team ID |

The production environment must continue allowing deployments from `main` only. The credential importer runs only for an explicitly selected notarized release. It uses a temporary runner keychain, never writes credentials into the app or repository, and deletes the keychain after building. Do not add the exported signing files to source control.

## Publish

Update the version and release filenames together before issuing a new public version. Open **Actions → Deploy → Run workflow**, select **main**, **website**, and **notarized**. Preview remains the default while BeeDazzle has no Developer ID credentials. Select **notarized** after account setup; missing credentials then stop the build instead of silently publishing an unsigned substitute.

The build signs the bundled Node helper first, then BeeDazzle, using a secure timestamp and hardened runtime. Node has only the JIT entitlement it needs. The app contains neither `get-task-allow` nor an entitlement to disable library validation. The helper lives in `Contents/MacOS`, the bundle's executable directory.

The build submits the archive with `notarytool`, requires Apple's `Accepted` result, staples the ticket, and checks Gatekeeper acceptance. Rejected or timed-out submissions stop publication. Inspect `dist/notarization-result.json` and, for rejection, `dist/notarization-log.json`. The final ZIP is created after stapling.

Staging extracts the actual ZIP and checks its signature, bundled Node execution, ticket and Gatekeeper status. Only those checks can produce `notarized: true` in the download manifest. The website then shows “Download for macOS” and omits the unnotarized-opening instructions. The deployment compares the public ZIP and manifest byte for byte with the build.

## Local notarized build

Install the Developer ID identity in your login keychain, then run `xcrun notarytool store-credentials beedazzle-release` and answer its secure prompts. With a JDK available:

```sh
BEEDAZZLE_RELEASE_MODE=notarized \
BEEDAZZLE_NOTARY_PROFILE=beedazzle-release \
bash scripts/build-macos.sh

BEEDAZZLE_RELEASE_MODE=notarized node scripts/stage-macos-download.mjs
BEEDAZZLE_RELEASE_MODE=notarized node scripts/verify-macos-download.mjs
```

Set `BEEDAZZLE_SIGN_IDENTITY` when multiple matching identities exist. `BEEDAZZLE_SIGN_KEYCHAIN` can select an explicit keychain. Normal developer builds default to preview mode. Apple acceptance cannot be tested without a valid paid account and signing credentials; preview CI checks do not establish notarization.

## References

- [Apple: notarizing macOS software](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)
- [Apple: customizing notarization](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow)
- [Apple: opening downloaded apps](https://support.apple.com/en-gb/102445)
