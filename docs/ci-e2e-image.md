# E2E runner image

The Frontend e2e and America/Denver CI jobs run in a prebuilt image, so a runner never downloads OS packages from a live Ubuntu mirror. The #859 release failed on exactly that download: apt crawled at 42 kB/s for 14 minutes. `scripts/ci-browser-setup.sh` still bounds and retries installs for anything that needs apt at run time, but an image removes the dependency.

- `ci/e2e-runner.Dockerfile`: the official Playwright image (`mcr.microsoft.com/playwright:v<version>-noble`, pinned by digest) plus `poppler-utils` for the print ruler e2e.
- `.github/workflows/e2e-image.yml`: builds and pushes `ghcr.io/rhionin/stockbot-e2e` on master when the Dockerfile changes, or on demand (`workflow_dispatch`). It smoke-tests the pushed image and prints the digest to pin.
- `scripts/validate_e2e_image.py`: runs in the `shell` job. It fails CI if the Dockerfile's Playwright version differs from `@playwright/test` in `frontend/package-lock.json`, or if a migrated job's `container.image` is not `ghcr.io/rhionin/stockbot-e2e@sha256:<digest>`, or if a migrated job still installs browsers or packages itself.

Go and Node still come from `actions/setup-go` and `actions/setup-node`, which download from GitHub's own release storage, not apt.

## Switching the jobs to the image (one-time)

The jobs cannot reference a digest before the image exists, so the switch takes two steps:

1. Merge the image and its workflow. Run **E2E runner image** from the Actions tab (or let the push trigger run it) and copy the digest it prints.
2. In `ci.yml`, give `e2e-shard` and `denver` `container: { image: ghcr.io/rhionin/stockbot-e2e@sha256:<digest>, credentials: { username: ${{ github.actor }}, password: ${{ secrets.GITHUB_TOKEN }} } }`, and delete their Poppler, Playwright cache and Playwright install steps. Update `WorkflowContractTests.test_retry_is_limited_to_browser_setup_steps` in `scripts/ci_browser_setup_test.py` to match. `validate_e2e_image.py` then enforces the pin.

Check that the package can be read by the jobs: the GHCR package must allow this repository's workflows access (package settings, Manage Actions access), and pull requests from forks, and possibly Dependabot, may not be able to pull it. Confirm that on the first Dependabot Playwright bump before relying on it.

## Bumping Playwright

Dependabot bumps `@playwright/test` in `frontend/package-lock.json`. `validate_e2e_image.py` fails until the image catches up, which is the point: a stale image would run the new tests against an old browser build.

1. In the Dependabot branch, change the Dockerfile's `FROM` to the new `v<version>-noble` tag and its digest (`docker buildx imagetools inspect mcr.microsoft.com/playwright:v<version>-noble`).
2. Merge that Dockerfile change, let **E2E runner image** publish, and copy the new digest into `ci.yml` in a follow-up commit. Until then the lockfile and image disagree, so land the Dockerfile and `ci.yml` bump together only after the image exists.

Until the image has run cleanly for a while, keep `scripts/ci-browser-setup.sh` as the fallback for jobs that have not moved.
