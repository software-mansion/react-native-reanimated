# Reanimated release guide

Reanimated follows [semver](https://semver.org/) whenever applicable.

1. Decide on the importance of this release and then choose a version number:

   - **patch** (last number) – small adjustments, fixes, in most cases only JS code is modified.
   - **minor** (middle number) – new features, all changes that applies to a patch release and fixes in the native code that couldn't be applied in a patch.
   - **pre-release** - versions before the official release (alpha, beta, rc) should be numbered from 1 (e.g. `5.0.0-rc.1`).

1. Make sure you're up-to-date:
   When releasing a patch or minor version, you ought to do it from the respective `x.x-stable branch`.

   - For patches:
     - `git switch <current-stable>` e.g. `git switch 3.17-stable` then `git pull`.
   - For minors:

   * <details><summary>Reanimated v4</summary>Create another stable branch from `main`, i.e.: `git switch main` then `git pull` then `git switch -c 4.20-stable`

    </details>

   - <details><summary>Reanimated v3</summary>Create another stable branch from the last one, i.e.: `git switch 3.17-stable` then `git pull` then `git switch -c 3.18-stable`. Then you need to cherry pick the PRs you want     to include in your release.

    </details>

1. Create a new release branch:

   - `git switch -c @username/release/reanimated-x.y.z`

1. Set the new version by running the following script in the repository root:

   - `cd packages/react-native-reanimated && yarn set-version --version x.y.z`

1. Move the changelog fragments into `CHANGELOG.md` by running the following script in the repository root (it needs `gh` to read the authors):

   - `yarn workspace react-native-reanimated changelog:squash x.y.z`

   The script reads the pull request number from the first `(#N)` in the subject of the commit that added the fragment. It fails when that subject has no `(#N)`. Add a `pr: N` line to that fragment and run the script again.

1. Check the public agent skill against the changelog of this release:

   - The skill is in [software-mansion-labs/skills](https://github.com/software-mansion-labs/skills), in `skills/react-native-best-practices/references/animations/` and `skills/react-native-best-practices/references/migrate-to-css-animations/`.
   - For each changelog entry that adds, changes, deprecates or removes a public API, a default value, a feature flag or a version requirement, or that fixes a bug that the skill names, make sure that the skill agrees with it.
   - If the skill needs a change, open a pull request in that repository. Merge it after each release that it covers is on npm.
   - Write the result in the description of the release PR: a link to that pull request, "Public skill: no change" or "Public skill: not checked".
   - This step does not block the release. If you skip it for an urgent release, write "Public skill: not checked" and do the check after the release.

1. Update the **Compatibility** in `packages/react-native-reanimated/compatibility.json`

1. Update `peerDependencies` in `packages/react-native-reanimated/package.json` to align with the versions declared in the **Compatibility** file.

1. Install Pods:

- <details><summary>Reanimated v4</summary>

  Run `yarn build-all` in the root directory.

</details>

- <details><summary>Reanimated v3</summary>

  run `bundle install && bundle exec pod install` in all example apps to update following files:

  - `fabric-example/ios/Podfile.lock`
  - `tvos-example/ios/Podfile.lock`
  - `macos-example/macos/Podfile.lock`

    </details>

---

7. <details><summary>Reanimated v3</summary>

   When releasing v3, make sure to update the branch used for nightly releases of Reanimated 3 in [the workflow](../../.github/workflows/npm-reanimated-publish-nightly.yml).

    </details>

---

8. Make sure the compatibility table in `compatibility.json` is up-to-date with supported versions of React Native and Worklets, including the RC releases. By default we support the last three minor versions

8. Testing:

   - Run `yarn test:e2e` in the repository root and ensure all tests pass before proceeding with the release.
   - Run the examples from Reanimated app, especially those affected by release changes.
   - Test each example app on each platform (if possible, run in both **release** and **debug** mode using **Android** and **iOS**).
   - On rare cases it might be necessary to also test unusual configurations, i.e. **release** app with a **development** bundle. Please consult the team for more instructions here.

8. In case of regressions, fix it in a separate PR, merge it then repeat relevant previous steps.

8. Commit your changes:

   - `git add --all`
   - `git commit -m "Release x.y.z"`
   - `git push --set-upstream origin <branch-name>`

8. Create a PR, named "Release x.y.z" for the stable branch e.g. `3.17-stable`. Examples:

   - patch version release [PR](https://github.com/software-mansion/react-native-reanimated/pull/6879).
   - minor version release [PR](https://github.com/software-mansion/react-native-reanimated/pull/7071).

8. Run the GitHub Action workflow to build the package:

   - [npm reanimated publish](https://github.com/software-mansion/react-native-reanimated/actions/workflows/npm-reanimated-publish.yml)
   - Select your branch as the destination for the workflow, make sure to leave the publish option unchecked to only build the package.
   - <img width="500" alt="dispatching the workflow" src="https://github.com/user-attachments/assets/5376cdaa-27e9-436b-9359-30cbdc172e11" />
   - **Caution**: Older branches might not have this workflow configured. Before releasing make sure to backport the workflow file to the branch you're releasing from.

8. Wait for the workflow to finish - it should take about 2 minutes.

8. Select your workflow from the list and download the artifact: <img width="500" alt="downloading the artifact" src="https://github.com/user-attachments/assets/f20b5c05-0403-4923-881e-697d3f268265" />

8. Unzip your artifacts:

   - `unzip react-native-reanimated-x.y.z.tgz.zip`
   - **Do not** double-click the file to extract it as it would extract it from both `zip` and `tgz` levels.

8. Test the package in a clean React Native app:

   - `npx @react-native-community/cli init MyApp --skip-install`
   - `cd MyApp`
   - `yarn add ~/Downloads/react-native-reanimated-x.y.z.tgz`
   - Add `plugins: ['react-native-worklets/plugin']` in `babel.config.js` - as in our [Getting Started](https://docs.swmansion.com/react-native-reanimated/docs/fundamentals/getting-started/) guide,
   - Copy [Bokeh Example](https://github.com/software-mansion/react-native-reanimated/blob/main/apps/common-app/src/apps/reanimated/examples/BokehExample.tsx) to `App.tsx`,
   - Open and build `ios/MyApp.xcworkspace` on iOS,
   - Run `open -a 'Android Studio'` and build on Android,
   - Start Metro using `yarn start --reset-cache`.

8. Test the package in a clean React Native Web app:

   - `npx create-expo-app my-app`
   - Set up using **Getting Started** tutorial from [Expo Docs](https://docs.expo.dev/workflow/web/),
   - `yarn add ~/Downloads/react-native-reanimated-x.y.z.tgz`
   - If you don't have `babel.config.js`, create it using [this instruction](https://docs.expo.dev/versions/latest/config/babel/),
   - Add `plugins: ['react-native-worklets/plugin']` in `babel.config.js` - as in our [Getting started](https://docs.swmansion.com/react-native-reanimated/docs/fundamentals/getting-started/) guide,
   - Copy [Bokeh Example](https://github.com/software-mansion/react-native-reanimated/blob/main/apps/common-app/src/apps/reanimated/examples/BokehExample.tsx) to `App.tsx` - when using **expo-router** find and copy to `index.tsx`,
   - Run dev: `npx expo start --web`,
   - Run release: `npx expo export -p web && npx serve dist --single`.
   - Run prebuild: `npx expo prebuild` to generate native code and ensure the app works correctly.

8. If something doesn't work you can fix it in this or in a separate PR (depending on the case), and repeat the steps.

8. If everything works fine you can merge the PR.

8. Upload the package to npm:

   - Run the workflow again, this time with the publish option checked to upload the package to npm. Make sure to select the right branch and properly configure the release type, version and npm tag if needed.

8. Check that the npm tags are set correctly:

   - The version tag list can be found [here](https://www.npmjs.com/package/react-native-reanimated?activeTab=versions).
   - It should look like this:
     - `latest` → Reanimated v4,
     - `reanimated-3`,
     - `reanimated-2`,
     - `reanimated-1`,
     - `nightly`,
     - `reanimated3-nightly`.
   - If you see something's wrong, run `npm dist-tag`.

8. After publishing briefly test if it works, when downloaded from npm:

   - `yarn cache clean` (to make sure it's not downloading a local copy from the cache) ,
   - `yarn add react-native-reanimated@x.y.z`,
   - And test across platforms using [Bokeh Example](https://github.com/software-mansion/react-native-reanimated/blob/main/apps/common-app/src/apps/reanimated/examples/BokehExample.tsx),
   - You can create another clean React Native app for this, or use the one you created before.

8. Create release on GitHub:

   - Go to the [Releases](https://github.com/software-mansion/react-native-reanimated/releases) tab in our repo,

   - Select **Draft a new release**,

   - Choose **tag** e.g. `3.17.2`:

     <img width="346" alt="upload_7933257ba4df136251188391ad2693f0" src="https://github.com/user-attachments/assets/383648da-ef25-4b84-83b5-1c484a702488" />

   - Choose **target** - it will a be current stable branch e.g. `3.17-stable`,

   - Choose **previous tag**:
     - For minor it will be a previous minor e.g. when releasing `4.2.0`, the **previous tag** is `4.1.0`,
     - For patch it will be previous release e.g. when releasing `3.17.2` the **previous tag** is `3.17.1`,

   - Attach previously downloaded artifact (`.tgz`),

   - Generate release notes,

   - When making at least a minor release or a patch release with numerous commits, please highlight the key changes beside the automatically generated notes, like [here](https://github.com/software-mansion/react-native-reanimated/releases/tag/3.17.0),

   - Make sure you've checked the right boxes:
     - **Set as pre-release** - select this when prereleasing (alpha, beta, rc),
     - **Set as the latest release** - check if releasing v4, don't check when dealing with v3 or v2.

8. After a minor release, open the post-release pull request to `main`. It moves `main` to the next `x.y.0-main` version and updates `compatibility.json`. In the same pull request, run the squash script in the repository root with the version and the date of the release:

   - `yarn workspace react-native-reanimated changelog:squash x.y.0 --date YYYY-MM-DD --cut origin/x.y-stable`

   `--cut` leaves the fragments that came to `main` after the stable branch was cut. They belong to the next release on `main`, also when a cherry-pick put them into `x.y.0` on the stable branch. Such an entry is then listed in both versions.

8. After a minor or major release, cut a docs version. Patch releases do not need it. Open a separate pull request to `main`, because the docs are published from `main`. Until then, the released docs are served only as `Unreleased` at `/docs/unreleased/`.

   - Worklets keeps one docs version for each minor. For Worklets `x.y.0`, run `yarn workspace docs-worklets docusaurus docs:version x.y`. Then, in `docs/docs-worklets/docusaurus.config.js`, add `'x.y': { label: 'x.y', banner: 'none' }` to `versions` and set `lastVersion` to `'x.y'`.
   - Reanimated keeps one docs version for each major, for example `4.x`. For a new major, for example `5.0.0`, run `yarn workspace docs-reanimated docusaurus docs:version 5.x`, add `5.x` to `versions` in `docs/docs-reanimated/docusaurus.config.js` and set `lastVersion` to it. For a new minor, replace the snapshot of the current major: remove it from `docs/docs-reanimated/versions.json`, delete its directory in `versioned_docs/` and its file in `versioned_sidebars/`, and run `docs:version` again with the same name.
   - The snapshot must document only released changes. The changelog fragments that the squash with `--cut` left on `main` are not in the release. Remove the docs for these changes from the snapshot. The current docs keep them.
   - Link pages through file paths, for example `../core/useSharedValue.mdx`, not through URL paths. Then each version links to its own pages.
   - Keep the URLs of the old latest version working. Each docs workspace (`docs/docs-reanimated`, `docs/docs-worklets`) has a `pending-redirects.json` file. It lists the pages of the old latest version that have no page at the same path in `Unreleased`, and the new path for each page. Move each entry whose `to` is a page of the new snapshot to `redirects` of `@docusaurus/plugin-client-redirects` in `docusaurus.config.js` of the same workspace, and remove it from the file. When its `to` is not a page of the new snapshot, for example because you removed the docs of an unreleased change from the snapshot, the new snapshot must have the page at its `from`. Restore the released version of that page in the snapshot and keep the entry in the file. It moves at the next docs version. If you cannot restore that page, remove the entry from the file and add a redirect from its `from` to a page of both the new snapshot and `Unreleased` to the config. You cannot add a redirect to the config while its `to` is not a page of the latest version: the plugin fails the build.
   - Run `node --experimental-strip-types scripts/validate-docs-redirects.mts` in the repository root.
   - Run `yarn build` in the docs workspace. It fails on broken links.

   The docs build in CI runs `scripts/validate-docs-released-versions.mts` on `main`. It fails when the newest stable release on npm (the `latest` dist-tag) or the newest stable release in `CHANGELOG.md` has no docs version, or when `lastVersion` does not cover the newer of the two. A Worklets release needs a minor docs version, such as `0.13`. A major docs version, such as `0.x`, does not count for Worklets.

   The docs build in CI also runs `scripts/validate-docs-redirects.mts` on `main`. It fails when a page of `lastVersion` has no page at the same path in `Unreleased` and no entry in `pending-redirects.json`, when an entry of `pending-redirects.json` starts at a path that is not a page of `lastVersion`, is not necessary, repeats a path, is also in `docusaurus.config.js` or points to a path that is not an `Unreleased` page, when a redirect in `docusaurus.config.js` points to a `/docs/` path that is not a page of `lastVersion`, or when a page of the docs version before `lastVersion` has no page at the same path in `lastVersion` and no redirect in `docusaurus.config.js` to a page of `lastVersion`. The last check fails when a release PR removes the entries from `pending-redirects.json` but does not add them to `docusaurus.config.js`. An entry of `pending-redirects.json` does not fix it, because the URL of the old page stopped working when the new version became the latest version. So when you move or delete a page of `lastVersion` in `docs/`, add `{ "from": "<old path>", "to": "<new path>" }` to `pending-redirects.json`, with paths without the version, for example `/docs/fundamentals/closures`. A page that is only in `Unreleased` has no released URL, so it needs no entry.

8. Share the good news with the team.

**Congratulations on releasing a new version of Reanimated!**
