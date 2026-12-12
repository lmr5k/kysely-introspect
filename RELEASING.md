# Releasing

A git tag triggers GitHub Actions, which builds, verifies, and publishes to npm via [trusted publishing](https://docs.npmjs.com/trusted-publishers). No long-lived npm token is stored anywhere; the publish job exchanges a short-lived GitHub OIDC token for an npm publish token at runtime. Provenance is automatic.

## One-time setup

On npmjs.com → `kysely-introspect` package → _Settings → Trusted Publisher → GitHub Actions_:

- Organization or user: `lmr5k`
- Repository: `kysely-introspect`
- Workflow filename: `ci.yml`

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

GitHub Actions sees the tag, runs lint, typecheck and tests, builds, and publishes to npm with [provenance](https://docs.npmjs.com/generating-provenance-statements). On success, a GitHub release is created for the tag.

## What CI does on a `v*` tag

| Job       | What it does                                                                                             |
| --------- | -------------------------------------------------------------------------------------------------------- |
| `verify`  | `npm ci` + `biome check` + `tsc --noEmit` + tests (also runs on every pull request).                     |
| `publish` | Verifies tag matches `package.json` version, builds, `npm publish` via OIDC, creates the GitHub release. |

## Notes

- The publish job re-checks that the tag version matches `package.json`'s version before publishing.
- `prepublishOnly` rebuilds locally if someone runs `npm publish` by hand, `dist/` can't go stale.
- To redo a failed release before npm has accepted it, delete the tag (`git tag -d vX.Y.Z` + `git push --delete origin vX.Y.Z`), fix, and re-tag. npm itself will reject republishing an already-published version.
- To yank a broken version that already shipped, prefer `npm deprecate kysely-introspect@X.Y.Z "Broken, use X.Y.(Z+1)"` over `npm unpublish` (which is only allowed within 72 hours and blocked if anything depends on the version).
