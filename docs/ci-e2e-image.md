# E2E runner image

The Frontend e2e CI jobs run in a prebuilt image, so a runner never downloads OS packages from a live Ubuntu mirror. The #859 release failed on exactly that download: apt crawled at 42 kB/s for 14 minutes. `scripts/ci-browser-setup.sh` still bounds and retries installs for anything that needs apt at run time, but an image removes the dependency.

- `ci/e2e-runner.Dockerfile`: the official Playwright image (`mcr.microsoft.com/playwright:v<version>-noble`, pinned by digest) plus `poppler-utils` for the print ruler e2e.
- `.github/workflows/e2e-image.yml`: builds and pushes `ghcr.io/rhionin/stockbot-e2e` on master when the Dockerfile changes, or on demand (`workflow_dispatch`). It smoke-tests the pushed image and prints the digest to pin.
- `scripts/validate_e2e_image.py`: runs in the `shell` job. It fails CI if the Dockerfile's Playwright version differs from `@playwright/test` in `frontend/package-lock.json`, or if a migrated job's `container.image` is not `ghcr.io/rhionin/stockbot-e2e@sha256:<digest>`, or if a migrated job still installs browsers or packages itself.

Go and Node still come from `actions/setup-go` and `actions/setup-node`, which download from GitHub's own release storage, not apt.

## Current state

`e2e-shard` in `ci.yml` runs in `ghcr.io/rhionin/stockbot-e2e@sha256:<digest>` and install nothing at run time. `scripts/validate_e2e_image.py` keeps that pin honest. The GHCR package must stay readable by this repository's workflows, and pull requests from forks, and possibly Dependabot, may not be able to pull it. Confirm that on the first Dependabot Playwright bump.

`scripts/ci-browser-setup.sh` is no longer called by `ci.yml`. It stays, with its tests, as the bounded-retry fallback if a job has to install packages at run time again.

## Bumping Playwright

Dependabot bumps `@playwright/test` in `frontend/package-lock.json`. `validate_e2e_image.py` fails until the image catches up, which is the point: a stale image would run the new tests against an old browser build.

Do it in one PR, because the lockfile, the Dockerfile and the pins only work together:

1. On a branch, take Dependabot's `frontend/package.json` and `frontend/package-lock.json`, and change the Dockerfile's `FROM` to the new `v<version>-noble` tag and its digest (`docker buildx imagetools inspect mcr.microsoft.com/playwright:v<version>-noble`).
2. Push the branch and run **E2E runner image** on it (`workflow_dispatch`). It publishes the image and prints the digest.
3. Pin that digest in `ci.yml` and in `off-signin-probe.yml`, which runs in the same image but isn't covered by the contract. The PR's own e2e jobs then run on the new image. It changes workflow files, so CJ merges it.

Merging republishes the image from master. The pinned digest stays valid; nothing needs to follow up.

Until the image has run cleanly for a while, keep `scripts/ci-browser-setup.sh` as the fallback for jobs that have not moved.
