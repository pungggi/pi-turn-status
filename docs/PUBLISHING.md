# Publishing `pi-working-timer`

Tag-driven CI publish with npm provenance. Follow the release recipe in the repository root `AGENTS.md`.

```bash
cd ~/source/pi/packages/pi-working-timer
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
```

## First-publish bootstrap (one-time)

npm Trusted Publishing cannot create a new package. The very first publish is manual:

1. Temporarily drop the `prepublishOnly` script in `package.json`, then `npm publish --access public` (no `--provenance`).
2. On npmjs.com, open the package, **Settings, Trusted Publisher**, and add:
   - **Organization or user:** `pungggi`
   - **Repository:** `pi-working-timer`
   - **Workflow filename:** `release.yml`
3. Restore `prepublishOnly`, commit. Every later publish is CI-only via OIDC.

## Auth after bootstrap

Leave `NPM_TOKEN` unset for pure OIDC. `release.yml` upgrades npm first (OIDC needs npm 11.5.1 or newer) and never writes an empty auth token.

Fallback only: a classic **Automation** token as the `NPM_TOKEN` repo secret.
