# Release cadflow

To publish a new version, do the following:

1. In `apps/desktop/package.json`, set `version` to the new version, for example `0.2.0`. In `docs/api/changes.md`, rename **Unreleased** to the same version, and write "No api changes." under it if it is empty. Merge both changes.
2. On the merge commit, run the scenarios on the shared test session and the scratch document, as [docs/internals/06_testing.md](../internals/06_testing.md) says. They include `api-examples`, which runs the examples in the api docs. CI cannot run them, because they need a signed-in Onshape account. Release only if they pass.
3. Tag the merge commit and push the tag:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

4. When the `release` workflow has passed, open the draft release named after the tag on GitHub, check it, and click **Publish release**. If it failed, delete the draft instead: it may hold installers already.

The workflow builds the installers on Windows, macOS and Linux and uploads them, with the version's api changes as the release notes, with the `latest*.yml` files the updater reads, to the draft. Installed apps see the version only once the draft is published. The workflow fails if the tag and the version differ, if `docs/api/changes.md` has no section for the version, or if an installer would keep cookies unencrypted.

To try packaging on your own computer without publishing, run `npm run build` and then `npx electron-builder --dir` in `apps/desktop`. The unpacked app is in `apps/desktop/dist`.
