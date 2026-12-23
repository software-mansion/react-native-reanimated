---
name: reanimated-release
description: Prepare a Reanimated patch release from a <X.Y>-stable branch - bump the version, rebuild app pods, open a release PR, and run the npm publish workflow as a dry run. On explicit request also does the real npm publish and the GitHub release. Use when asked to prepare, cut, or release Reanimated X.Y.Z, or after a cherry-pick thread is fully merged.
---

# Prepare a Reanimated patch release

Cuts a release of `react-native-reanimated` from a stable branch (e.g. `4.3-stable`) in an isolated worktree: version bump via package scripts, pod lockfile regeneration, a `release(Reanimated): X.Y.Z` PR, and a dry-run of the `npm reanimated publish` workflow linked from the PR description. On explicit request it also runs the real npm publish (step 13) and creates the GitHub release with the published tarball attached (step 14).

Reference examples: PR #10797 (`release(Reanimated): 4.7.1`, with the changelog squash) and PR #10427 (`release(Reanimated): 4.5.5`, before the changelog fragments).

## Inputs

- **Version** — e.g. `4.7.2`. Infer the branch from it: `4.7-stable`.
- **Release branch** — `<X.Y>-stable`.
- Optionally the cherry-pick tracking issue ("Reanimated X.Y.Z cherry-pick thread") — verify every cherry-pick PR in it is merged before starting.

## Naming conventions

| Thing | Pattern |
|---|---|
| `<you>` | your GitHub login (`gh api user --jq .login`) |
| Worktree path | `../rnr-release-<version>` (sibling of the repo; `rnr` because it's a Reanimated release) |
| Branch | `@<you>/reanimated/release-<version>` |
| Commit + PR title | `release(Reanimated): <version>` |
| PR body | `## Summary` / `Releasing Reanimated <version>` / `Public skill: <pull request URL, "no change" or "not checked">` (step 3b) / `Dry run CI: <run URL>` (bare URL). **No AI preamble** — recent release PRs (#10797, #10427) don't carry one. |

## Expected diff

These files, matching prior release commits:

- `packages/react-native-reanimated/package.json` (version)
- `packages/react-native-reanimated/src/platform-specific/jsVersion.ts` (version)
- `apps/fabric-example/ios/Podfile.lock` (RNReanimated pinned to new version)
- `apps/tvos-example/ios/Podfile.lock` (same)
- The changelog (step 3a): `packages/react-native-reanimated/CHANGELOG.md`, plus the deleted fragments in `packages/react-native-reanimated/changelog/` on `4.7-stable` and newer.

`apps/macos-example/macos/Podfile.lock` is **not** part of a release commit — see gotchas.

## Procedure

### 1. Verify the branch tip

```bash
git fetch origin <release-branch>
git log --oneline -5 origin/<release-branch>
```

Confirm all expected cherry-picks are present (cross-check the tracking issue).

### 2. Worktree + install

```bash
git worktree add -b '@<you>/reanimated/release-<version>' \
  ../rnr-release-<version> origin/<release-branch>
cd ../rnr-release-<version>
yarn install
```

`yarn install` is mandatory in a fresh worktree — workspace scripts and the pre-commit hook fail without it ("Couldn't find the node\_modules state file").

### 3. Bump the version

```bash
yarn workspace react-native-reanimated set-version --version <version>
```

Updates `package.json` and `src/platform-specific/jsVersion.ts`, prints the previous version. Never hand-edit these.

### 3a. Update the changelog

On `4.7-stable` and newer, move the changelog fragments into `CHANGELOG.md`. The script needs `gh` to read the authors:

```bash
yarn workspace react-native-reanimated changelog:squash <version>
```

If a fragment has no `pr: N` line, it reads the PR number from the first `(#N)` in the subject of the commit that added it.
It fails when neither source gives a PR number. Then add a `pr: N` line to that fragment and run it again (see `packages/react-native-reanimated/RELEASE.md`).

Branches older than `4.7-stable` have no fragments. `4.5-stable` and older have no `CHANGELOG.md`, so skip this step there. On
`4.6-stable`, move the `## Unpublished` entries in `packages/react-native-reanimated/CHANGELOG.md` under a new
`## <version> — <YYYY-MM-DD>` heading by hand, and keep the empty `## Unpublished` section above it.

### 3b. Check the public skill

The public animations skill is in [software-mansion-labs/skills](https://github.com/software-mansion-labs/skills), in
`skills/react-native-best-practices/references/animations/` and
`skills/react-native-best-practices/references/migrate-to-css-animations/`. It must agree with each released version.

Read the `## <version>` section that step 3a wrote to `CHANGELOG.md`. For each entry that adds, changes, deprecates or
removes a public API, a default value, a feature flag or a version requirement, or that fixes a bug that the skill
names, find the statements of the skill that the entry makes wrong or incomplete.

- If the skill needs a change, open a pull request in `software-mansion-labs/skills` and give its link to the user. Do
  not merge it before each release that it covers is published (step 13).
- Pull requests in that repo that wait for this release (see the PR template) are a part of this check.
- Put the result in the body of the release PR (step 8): `Public skill: <pull request URL>`, `Public skill: no change`
  or `Public skill: not checked`.
- If the same cherry-picks go to more than one minor, check the entries that the releases share one time. Check the
  entries that only one release has for that release. The result line of each release PR covers all entries of that
  release: give the URL of each skill pull request that applies to it.

This step does not block the release. Do not wait for a review of the skill pull request. If the user tells you to skip
the check, or if you cannot do it (for example, you have no access to that repo), write `Public skill: not checked`,
tell the user, and continue.

### 4. Build the packages

```bash
yarn build   # in the worktree root
```

Runs `prepare-vscode` and `build-packages` (builds `react-native-reanimated`, which builds Reanimated and its Babel plugin as dependencies). Do this before `build-apps`.

### 5. Format and lint

```bash
yarn format
yarn lint
```

Both run across all workspaces (minutes — background them if needed). They must not change the working tree beyond the version bump — if `format` touches anything or `lint` fails, stop and investigate before committing.

### 6. Rebuild app pods

```bash
yarn build-apps   # in the worktree root; takes minutes — run in background
```

This runs `build` in `common-app` and every `*-example` workspace in parallel. **Expected partial failure**: on older stable branches `macos-example` fails the podspec compatibility assert (`worklets_assert_minimal_react_native_version`), because `compatibility.json` for the Reanimated minor doesn't include the RN version `react-native-macos` pairs with. This failure predates the bump (the old version fails identically) and prior release commits ship without the macos lockfile — ignore it, but verify both iOS lockfiles did regenerate before the failure stopped the run:

```bash
grep 'RNReanimated (' apps/fabric-example/ios/Podfile.lock apps/tvos-example/ios/Podfile.lock
```

`macos-example`'s `build` script runs `toggle-bundle-mode --off` as its first command, whether or not the build later fails. That rewrites `package.json`, `yarn.lock` and the `babel.config.js` and `metro.config.js` of `fabric-example` and `tvos-example`. Revert them and reinstall:

```bash
git checkout -- package.json yarn.lock \
  apps/fabric-example/babel.config.js apps/fabric-example/metro.config.js \
  apps/tvos-example/babel.config.js apps/tvos-example/metro.config.js
yarn install
```

Run step 5 before this step, not in parallel with it: `build-apps` changes `package.json` and `node_modules` while it runs.

If the lockfiles show the new version and `git status` shows only the expected files, proceed.

### 7. Commit and push

```bash
git add <the files listed in "Expected diff">
git commit -m 'release(Reanimated): <version>'
git push -u origin '@<you>/reanimated/release-<version>'
```

### 8. Open the release PR

Open it ready-for-review (omit `--draft`); drafting is optional. The body is the minimal lines below — **no AI preamble** (recent release PRs #10797 / #10427 don't carry one). The CI link is added in step 10.

```bash
gh pr create --base <release-branch> \
  --head '@<you>/reanimated/release-<version>' \
  --title 'release(Reanimated): <version>' \
  --body '## Summary

Releasing Reanimated <version>

Public skill: <pull request URL, "no change" or "not checked">'
```

### 9. Dispatch the publish workflow as a dry run

```bash
gh workflow run 'npm reanimated publish' --ref '@<you>/reanimated/release-<version>' \
  -f publish=false -f release-type=stable -f version=<version>
```

`publish=false` (also the default) maps to `dry-run: true` in the shared `software-mansion/npm-package-publish` action — the run packs the tarball and uploads it as an artifact but cannot publish. Never pass `publish=true` without an explicit user request.

Grab the run URL:

```bash
gh run list --workflow 'npm reanimated publish' \
  --branch '@<you>/reanimated/release-<version>' --limit 1 --json url,databaseId
```

### 10. Link the run in the PR description

`gh pr edit` fails in this repo with a GraphQL "Projects (classic)" deprecation error. Patch via REST instead:

```bash
gh api repos/software-mansion/react-native-reanimated/pulls/<N> -X PATCH -f body='...'
```

### 11. Verify the dry run

Wait for the run to complete (Monitor/poll `gh run view <id>`), then confirm in the job log:

- dispatch inputs show `publish: false` and the action received `dry-run: true`;
- the publish line ends with `(dry-run)`: `npm notice Publishing to https://registry.npmjs.org/ with tag <tag> and default access (dry-run)`;
- the tag is sane: `legacy` when releasing a patch for an older minor, `latest` for the current one (decided by `should-be-latest.js`).

```bash
jobid=$(gh run view <run-id> --json jobs --jq '.jobs[0].databaseId')
gh api "repos/software-mansion/react-native-reanimated/actions/jobs/$jobid/logs" | grep -e 'dry' -e 'Publishing to'
```

A dry run leaves no trace on the npm registry, so the workflow log is the authoritative evidence.

### 12. Smoke-test fabric-example (when asked)

Verify the release branch tip runs in development on both platforms, using argent (load `argent-react-native-app-workflow` first):

- Start Metro from the release worktree: `yarn react-native start --port <port>` in `apps/fabric-example`. 8081/8082 are often taken by other sessions — check with `lsof -nP -i :<port>` and pick a free one; never kill an existing Metro, it may belong to another active session.
- iOS: `yarn react-native run-ios --udid <udid> --port <port> --scheme "Debug FabricExample"`, then `xcrun simctl spawn <udid> defaults write org.reactjs.native.example.FabricExample RCT_jsLocation "localhost:<port>"` and relaunch. A "React Native version mismatch" redbox whose native version matches another branch means a stale install survived (happens when the CoreSimulator session breaks mid-install) — `reinstall-app` from `ios/Build/Products/Debug-iphonesimulator/FabricExample.app` and re-apply `RCT_jsLocation` (reinstall clears it).
- Android: `yarn react-native run-android --deviceId <serial> --port <port> --active-arch-only` — `gradle.properties` pins all four ABIs, so always pass `--active-arch-only` for a single-emulator check. Then `adb -s <serial> reverse tcp:8081 tcp:<port>`.
- Verify: the examples list renders, an animation example actually animates (e.g. "Detach animated styles" or "Bokeh"), and `globalThis._REANIMATED_VERSION_CPP` (via `debugger-evaluate`) equals the release version.

### 13. Actual publish (separate, explicit step)

Only after the user reviews, merges the release PR, and explicitly asks: re-dispatch the workflow with `-f publish=true` (same `release-type` and `version`). **Dispatch against the merged stable branch, not the release worktree branch** — the release branch auto-deletes on merge, so `--ref '@<you>/reanimated/release-<version>'` would fail with "ref not found":

```bash
gh workflow run 'npm reanimated publish' --ref <X.Y>-stable \
  -f publish=true -f release-type=stable -f version=<version>
```

Verify the job log the same way as step 11, but the real-publish signature has **no** `(dry-run)` suffix:

- `dry-run: false` in the dispatch inputs;
- `npm notice Publishing to https://registry.npmjs.org/ with tag <tag> and default access` (no `(dry-run)`), followed by `+ react-native-reanimated@<version>`.

Never do this as part of preparing the release.

### 14. GitHub release (after publish)

The publish workflow only pushes to npm — it does **not** create the git tag or the GitHub release. Do that manually once published. Convention: release title `Reanimated - X.Y.Z`, git tag `X.Y.Z` (see prior releases via `gh release list`).

```bash
git fetch origin <X.Y>-stable   # the merged release commit must be in the ref
sha=$(git rev-parse origin/<X.Y>-stable)   # FULL 40-char SHA — see gotcha
gh release create <version> --draft --target "$sha" \
  --title 'Reanimated - <version>' \
  --generate-notes --notes-start-tag <previous-version>
```

- **`--target` must be the full 40-char SHA.** An abbreviated SHA returns `HTTP 422: target_commitish is invalid`.
- `--generate-notes --notes-start-tag <previous-version>` reproduces the `## What's Changed` list plus the `<previous-version>...<version>` compare link, matching prior releases.
- For a patch of an older minor, add `--latest=false`. Only a release of the newest minor is marked as the latest release
  (for example, `Reanimated - 4.5.5` is not the latest release).
- Created with `--draft`; the `<version>` git tag is only created when the draft is published. Leave publishing the draft to the user unless they ask.

Attach the published tarball to the release:

```bash
npm pack react-native-reanimated@<version>            # downloads the published .tgz
gh release upload <version> react-native-reanimated-<version>.tgz
```

### 14a. Release the public skill change (after publish)

If step 3b gave one or more pull requests in `software-mansion-labs/skills`, tell the user that each of them can merge
when each release that it covers is published. Do not merge them yourself unless the user asks. If the result of step 3b
was `not checked`, tell the user that the check is still open.

### 15. Cleanup (after the PR is merged)

```bash
xcrun simctl spawn <udid> defaults delete org.reactjs.native.example.FabricExample RCT_jsLocation   # only if you ran step 12
git worktree remove ../rnr-release-<version>
git branch -D '@<you>/reanimated/release-<version>'
```

### 16. Cut the docs version (after a minor or major release)

Skip this step for a patch release. After `<X.Y>.0` is published, open a separate PR to `main` that snapshots the `Unreleased` docs. The docs are published from `main`. Follow the docs step in `packages/react-native-reanimated/RELEASE.md`.

Reanimated keeps one docs version for each major, for example `4.x`. For a new minor, replace the `<major>.x` snapshot: remove it from `docs/docs-reanimated/versions.json`, delete `versioned_docs/version-<major>.x/` and `versioned_sidebars/version-<major>.x-sidebars.json`, then run:

```bash
yarn workspace docs-reanimated docusaurus docs:version <major>.x
```

For a new major, cut the new `<major>.x` version, add it to `versions` in `docs/docs-reanimated/docusaurus.config.js` and set `lastVersion` to it. Reference: PR #11048, which cut `4.x`.

- The snapshot must document only released changes. The changelog fragments that `changelog:squash --cut` left on `main` are not in the release. Remove the docs for them from the snapshot.
- Move each entry of `docs/docs-reanimated/pending-redirects.json` whose `to` is a page of the new snapshot to `redirects` of `@docusaurus/plugin-client-redirects` in `docs/docs-reanimated/docusaurus.config.js`, and remove it from the file. These redirects keep the URLs of the old latest version working. When its `to` is not a page of the new snapshot, for example because you removed the docs of an unreleased change from the snapshot, the new snapshot must have the page at its `from`. Restore the released version of that page in the snapshot and keep the entry in the file. It moves at the next docs version. If you cannot restore that page, remove the entry from the file and add a redirect from its `from` to a page of both the new snapshot and `Unreleased` to the config. A redirect cannot go into the config while its `to` is not a page of the latest version, because the plugin fails the build.
- Run `node --experimental-strip-types scripts/validate-docs-redirects.mts` in the repository root. It fails when an old latest page has no page at the same path and no redirect, when an entry of `pending-redirects.json` starts at a path that is not a page of the new snapshot, when a redirect in the config points to a path that is not a page, or when a page of the docs version before the new snapshot has no page at the same path in the new snapshot and no redirect in the config. The last check fails when you remove an entry from `pending-redirects.json` but do not add it to the config.
- Run `yarn build` in the docs workspace.
- Until this PR is merged, the docs build in CI fails for changes to `main`. `scripts/validate-docs-released-versions.mts` checks that the npm `latest` version and the newest `CHANGELOG.md` version each have a docs version, and that `lastVersion` covers the newer of the two.

## Confirmation checkpoints

- Before `gh pr create` — confirm version and branch tip contents if anything looks off (e.g. unexpected commits on the stable branch).
- Before any dispatch with `publish=true` — always; publishing is irreversible.

## Gotchas checklist

- [ ] Fresh worktree without `yarn install` breaks workspace scripts and the pre-commit hook.
- [ ] `yarn build-apps` fails in `macos-example` on older stable branches — pre-existing compatibility gap, not caused by the bump; release commits ship without the macos lockfile.
- [ ] `yarn build-apps` toggles Bundle Mode off through `macos-example` — revert the toggled files (step 6) and stage explicit paths, never `git add -A`.
- [ ] The final diff must be exactly the files listed above; anything else means the branch or build did something unexpected.
- [ ] `publish=false` is the workflow default, but pass it explicitly so the intent is visible in the run's inputs.
- [ ] `gh pr edit` is broken by the projectCards GraphQL deprecation — use `gh api ... -X PATCH -f body=`.
- [ ] Verify a dry run via the workflow log, not the npm registry.
- [ ] Branch names contain `@` and the workflow name contains spaces — quote both in shell.
- [ ] npm tag: `legacy` for old-minor patches is correct, not a bug.
- [ ] Actual publish (step 13) must dispatch `--ref <X.Y>-stable`, not the release worktree branch — that branch auto-deletes on merge.
- [ ] The publish workflow does NOT create git tags or GitHub releases — that's the manual step 14.
- [ ] `gh release create --target` needs the FULL 40-char SHA; an abbreviated SHA returns HTTP 422 "target\_commitish is invalid".
- [ ] Patches often target more than one maintained minor (e.g. current + previous, when the older line is still supported) — run this skill once per minor, each from its own `<X.Y>-stable` branch.
