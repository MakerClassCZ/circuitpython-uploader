# Publishing the extension

The `build` job of `.github/workflows/ci.yml` runs the tests and packages the universal `.vsix`
plus one per platform on every push and pull request. A tag `vX.Y.Z` (X.Y.Z = `version` in
package.json, checked) makes two more jobs run: `release` attaches the universal `.vsix` to a
GitHub Release, and `publish` sends the per-platform `.vsix` files to the Visual Studio
Marketplace and to Open VSX, then the universal one as the fallback for platforms without their
own package. Each store is skipped until it is set up, so the tag is harmless before then.

## One-time setup

### GitHub

1. Settings > Environments > New environment `marketplace`. Add yourself as a required reviewer
   and limit it to tags `v*` (Deployment branches and tags > Selected > tag rule `v*`).

### Visual Studio Marketplace (Trusted Publishing, no token)

1. On https://marketplace.visualstudio.com/manage, open the publisher **makerclass**.
2. Add a Trusted Publishing (OIDC) policy for GitHub Actions: repository
   `MakerClassCZ/circuitpython-uploader`, workflow `ci.yml`, environment `marketplace`.
3. In GitHub, Settings > Secrets and variables > Actions > Variables: `VSCE_TRUSTED_PUBLISHING` =
   `true` (repository or `marketplace` environment variable). Without it the step is skipped.

The job runs `npx @vscode/vsce@4.1.1 publish --oidc` with `id-token: write`. Personal access
tokens for all organizations were retired on 2026-12-01, so there is no `VSCE_PAT` path.

### Open VSX

1. Sign in at https://open-vsx.org with GitHub, link an Eclipse account and sign the Publisher
   Agreement (profile page).
2. Create an access token (Settings > Access Tokens).
3. Create the namespace once: `npx ovsx@1.4.0 create-namespace makerclass -p TOKEN`. (Checked
   2026-12-07: the namespace `makerclass` does not exist yet. If the CP Desktop Lab extension
   created it since, skip this step.)
4. Ask for the namespace to be verified (an issue at https://github.com/EclipseFdn/open-vsx.org).
5. In GitHub, add the token as the secret `OVSX_PAT` of the `marketplace` environment (or of
   the repository). Without it the step is skipped.

## A release

1. Run the hardware checklist at the end of readme.md.
2. Bump `version` in package.json, describe it in CHANGELOG.md and the readme, commit.
3. `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. Approve the `marketplace` environment in the workflow run.

Rerunning the workflow for the same tag is safe: both stores skip packages they already have
(`--skip-duplicate`) and the release step replaces the `.vsix` on the existing GitHub Release.
A changed package, though, needs a new version: the stores never replace a published one.

## By hand

```
npm ci
npm test
npm run package
```

`npm run package` writes `circuitpython-uploader-X.Y.Z.vsix` (universal, all prebuilds) and
`circuitpython-uploader-<target>-X.Y.Z.vsix` for win32-x64, win32-arm64, darwin-x64, darwin-arm64,
linux-x64, linux-arm64 and linux-armhf, each with only its own serialport prebuild.
