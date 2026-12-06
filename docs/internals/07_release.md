# Releases and updates

cadflow ships as electron-builder installers on GitHub Releases: NSIS on Windows, DMG and zip on macOS, AppImage on Linux. There is no server of our own.

- **Drafts first.** A version tag uploads the installers to a draft release. Installed apps see the version only after a person publishes the draft.
- **One update path.** A fix for an Onshape change is an ordinary release. The app downloads updates in the background, so a fix reaches people on their next restart.
- **No signing required.** Every download is checked against the SHA-512 hash in the release's `latest*.yml`, which electron-updater does. Unsigned Windows builds show a SmartScreen warning once, at first install. macOS updates itself only when the build is signed.
- **The repository is private.** electron-updater cannot read a private repository's releases without a token, so installed apps cannot update themselves until the repository is public or updates move to a public releases repository. Builds still publish.
- **The app id is `com.upright.cadflow.desktop`,** apart from the earlier app's `com.upright.cadflow`, so installing this app never replaces that one.

How to cut a release is in [docs/operations/releasing.md](../operations/releasing.md).
