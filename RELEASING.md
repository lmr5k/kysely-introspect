# Releasing

A git tag triggers GitLab CI, which builds, verifies, and publishes to npm via [trusted publishing](https://docs.npmjs.com/trusted-publishers). No long-lived npm token is stored anywhere; the publish job exchanges a short-lived GitLab OIDC token for an npm publish token at runtime. Provenance is automatic.

## One-time setup

1. On npmjs.com → `kysforge` package → *Settings → Trusted Publishers → Add → GitLab*:
   - Organization: `Mr5K`
   - Project: `kysforge`
   - Workflow filename: `.gitlab-ci.yml`
   - Ref pattern (recommended): `refs/tags/v*` — restricts publishes to release tags.
2. Protect the tag pattern `v*` under GitLab *Settings → Repository → Protected tags* so only maintainers can push release tags.

## Cutting a release

From `main`, with a clean working tree:

```bash
npm run release -- patch     # bump: patch | minor | major | <explicit version>
```

The script will:

1. Bump the version in `package.json`.
2. Commit the bump as `release: vX.Y.Z`.
3. Create the tag `vX.Y.Z`.

Then push:

```bash
git push --follow-tags
```

GitLab CI sees the tag, runs lint + typecheck, builds, and publishes to npm with [provenance](https://docs.npmjs.com/generating-provenance-statements). On success, a GitLab Release entry is created at *Deploy → Releases*.

## What CI does on a `v*` tag

| Stage     | Job       | What it does                                                                       |
| --------- | --------- | ---------------------------------------------------------------------------------- |
| `verify`  | `verify`  | `npm ci` + `biome check` + `tsc --noEmit` (also runs on every branch / MR push).   |
| `publish` | `publish` | Verifies tag matches `package.json` version, builds, `npm publish` via OIDC.       |
| `release` | `release` | Creates a GitLab Release entry pointing at the published npm version.              |

## Notes

- The publish job re-checks that the tag version matches `package.json`'s version before publishing.
- `prepublishOnly` rebuilds locally if someone runs `npm publish` by hand, `dist/` can't go stale.
- To redo a failed release before npm has accepted it, delete the tag (`git tag -d vX.Y.Z` + `git push --delete origin vX.Y.Z`), fix, and re-tag. npm itself will reject republishing an already-published version.
- To yank a broken version that already shipped, prefer `npm deprecate kysforge@X.Y.Z "Broken, use X.Y.(Z+1)"` over `npm unpublish` (which is only allowed within 72 hours and blocked if anything depends on the version).
