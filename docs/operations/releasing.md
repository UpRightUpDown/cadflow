# Release cadflow

To publish a new version, do the following:

1. In `apps/desktop/package.json`, set `version` to the new version, for example `0.2.0`, and merge that change.
2. Tag the merge commit and push the tag:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

The `release` workflow builds the installers on Windows, macOS and Linux and publishes them, with the `latest*.yml` files the updater reads, to a GitHub Release named after the tag. The workflow fails if the tag and the version differ.

To try packaging on your own computer without publishing, run `npm run build` and then `npx electron-builder --dir` in `apps/desktop`. The unpacked app is in `apps/desktop/dist`.
