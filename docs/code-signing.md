# Code signing (Windows)

Windows releases are signed by [SignPath](https://about.signpath.io) with a certificate from the [SignPath Foundation](https://signpath.org). SignPath holds the private key. GitHub Actions submits builds as a *CI user*, a SignPath account that cannot log in and only has an API token.

## How it works

The [release workflow](../.github/workflows/electorrent-workflow.yml) treats every platform the same:

1. `plan` decides whether this is a release and which signing policy applies.
2. `build` runs `npm run dist` on each platform, signs the result and uploads it as a workflow artifact. It never publishes.
3. `release` uploads the files of all platforms to the draft release. It only runs if every platform succeeded.

| Build | Signing policy | Certificate |
| --- | --- | --- |
| `master` with a draft release `v<version>` | `release-signing` | production |
| Any other branch build or pull request | `test-signing` | self-signed, for testing only |
| Forks and Dependabot, which cannot access the token | none | unsigned |

Until `SIGNPATH_RELEASE_SIGNING` is `true`, releases are unsigned.

electron-builder signs macOS builds itself (ad hoc). It cannot do the same with SignPath, because SignPath only accepts files that were first uploaded as a GitHub workflow artifact, so that it can verify where they were built. The [`sign-windows`](../.github/actions/sign-windows/action.yml) action does this with two signing requests:

1. `app`: `Electorrent.exe` and its launcher stub.
2. `installer`: `electorrent-Setup-<version>.exe`, rebuilt from the signed application.

`Squirrel.exe` and the Electron DLLs are upstream binaries. The SignPath Foundation terms do not allow signing them with our certificate, so they stay unsigned.

## GitHub settings

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `SIGNPATH_API_TOKEN` | API token of the CI user |
| Variable | `SIGNPATH_ORGANIZATION_ID` | SignPath organization ID |
| Variable | `SIGNPATH_RELEASE_SIGNING` | `true` once the production certificate is active |

## SignPath settings

* Trusted build system: predefined `GitHub.com`, added to the organization and linked to the project.
* Project: slug `Electorrent`, repository URL `https://github.com/tympanix/Electorrent`.
* Artifact configurations: slugs `app` and `installer`, copied from [`.signpath/artifact-configurations`](../.signpath/artifact-configurations). SignPath does not read these files, so update both places.
* Signing policy `test-signing`: test certificate, CI user as submitter.
* Signing policy `release-signing`: production certificate, CI user as submitter, manual approval, origin verification, allowed branch `master`.

## Releasing

1. Create a draft release with tag `v<version>` and push the version bump to `master`.
2. Approve the `app` signing request in SignPath, then the `installer` request that follows. Each waits up to 2.5 hours.
3. Publish the draft once the `release` job has finished.
