# Releases and updates

cadflow ships as electron-builder installers on GitHub Releases: NSIS on Windows, DMG and zip on macOS, AppImage on Linux. There is no server of our own.

- **Drafts first.** A version tag uploads the installers to a draft release. Installed apps see the version only after a person publishes the draft.
- **One update path.** A fix for an Onshape change is an ordinary release. The app downloads updates in the background, so a fix reaches people on their next restart.
- **No signing required.** Every download is checked against the SHA-512 hash in the release's `latest*.yml`, which electron-updater does. Unsigned Windows builds show a SmartScreen warning once, at first install. macOS updates itself only when the build is signed; an unsigned macOS cadflow shows **Download update**, which opens the release page.
- **Installed builds encrypt cookies.** The packaging turns on Electron's cookie-encryption fuse, so Chromium encrypts cookies, the Onshape session among them, with the system's key store: DPAPI on Windows, the Keychain on macOS, libsecret or KWallet on Linux. Where Linux has no secret store, Chromium falls back to a fixed key, which hides nothing but is no worse than plain text. A cookie stored in plain text before the switch is still read, and is encrypted when its site next sets it. Electron has no such switch for a run from source (`npm run dev`, and `cadflow launch` and the scenarios unless `CADFLOW_APP` names an installed cadflow), so those keep cookies in plain text.
- **The repository is private.** electron-updater cannot read a private repository's releases without a token, so installed apps cannot update themselves until the repository is public or updates move to a public releases repository. Each check gets a 404, which goes to the log and nowhere on screen. Builds still publish.
- **Checks follow the update setting.** Automatic checks 30 seconds after start and every hour; the other modes check once at start, only when asked, or never. A run from source never checks. `CADFLOW_UPDATE_FEED` points a run at a feed on this computer for testing; an update from it downloads and is checked but is never installed.

How to cut a release is in [docs/operations/releasing.md](../operations/releasing.md).
