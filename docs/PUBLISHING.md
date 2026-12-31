# Publishing `pi-turn-status`

Tag-driven CI publish with npm provenance. Follow the release recipe in the repository root `AGENTS.md`.

```bash
cd ~/source/pi/packages/pi-turn-status
# work on a feature branch, tests + typecheck green
git checkout -b feat/<short>
npm test && npm run typecheck
# bump version in package.json, add CHANGELOG.md entry
git add -A && git commit -m "release: X.Y.Z"
git push -u origin feat/<short>
gh pr create --base main --fill
gh pr merge --squash
git fetch origin && git checkout main && git pull --ff-only
git tag vX.Y.Z && git push origin vX.Y.Z
gh run watch
npm view pi-turn-status version    # expect X.Y.Z
```

The tag and `package.json` must match. `release.yml` fails the run otherwise, before anything reaches npm.

## Status

- **`0.1.0`** was published manually on 2026-12-31, without provenance. This is the one-time bootstrap described below.
- **`0.1.1`** was the first CI publish, on 2026-12-31. It went through the Trusted Publisher with OIDC and a signed provenance statement. Every later version publishes the same way.
- **`0.0.0-stage`** is a placeholder that npm creates when a new package is reserved with `npm stage publish`. It holds no package code and is not the `latest` tag.

## First-publish bootstrap (one-time)

npm Trusted Publishing cannot create a new package. The very first publish is manual:

1. Temporarily drop the `prepublishOnly` script in `package.json`, then `npm publish --access public` (no `--provenance`).
2. On npmjs.com, open the package, **Settings, Trusted Publisher**, and add:
   - **Organization or user:** `pungggi`
   - **Repository:** `pi-turn-status`
   - **Workflow filename:** `release.yml`
   - **Allowed actions:** tick **`npm publish`**. npm allows only `npm stage publish` on configs created after 2026-09-03, so a direct `npm publish` fails with `E403 … OIDC permission denied for this action`. No CLI command changes this setting. Use the browser.
3. Restore `prepublishOnly`, commit. Every later publish is CI-only via OIDC.
4. Verify the config within 2 days. npm expires a new Trusted Publisher config whose first successful publish does not happen in that time. Push a patch release tag and check the result:

   ```bash
   npm view pi-turn-status@<X.Y.Z> _npmUser dist.attestations
   # expect "GitHub Actions <npm-oidc-no-reply@github.com>" and a provenance attestation
   ```

   If the config expired, delete it on npmjs.com, add it again with `npm publish` allowed, and publish a new version.

## Auth after bootstrap

Leave `NPM_TOKEN` unset for pure OIDC. `release.yml` upgrades npm first (OIDC needs npm 11.5.1 or newer) and never writes an empty auth token.

Fallback only: a classic **Automation** token as the `NPM_TOKEN` repo secret.

## Failed release

```bash
# fix the workflow on the default branch, then either:
gh run rerun <run-id> --failed        # tag commit already contains the fix
# or, only if the version never reached npm:
git tag -f vX.Y.Z && git push origin vX.Y.Z --force
```

- **`E403 … OIDC permission denied for this action`** is not a workflow bug. The log shows a signed provenance statement, and npm still refuses the write. Tick `npm publish` under **Allowed actions** on npmjs.com, then run `gh run rerun <run-id> --failed`. No tag change is needed.
- **`version drift`** means tag and `package.json` differ. Fix the version, merge, and move the tag only if nothing reached npm.

Never retag a version that already landed on npm. Bump instead.
