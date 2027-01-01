#!/usr/bin/env python3
"""Decide which CI areas a set of changed files can affect.

Each area is an ordered list of GitHub paths globs. A leading "!" excludes,
and the last pattern that matches a file wins, like a workflow paths filter.
An area runs when any changed file ends up included.

Every list but firmware, watch_worker and infra starts from "**", so a file nobody
listed runs the area. An exclusion is a claim that nothing the area runs reads
that path. Tests here read across trees (Go reads deploy/, shared/contract.ts,
docs/design/api-contract.md and firmware vectors; Vitest reads a firmware
source file), so add an exclusion only after searching the area's tests for
reads of that path, and re-include the exceptions after it.

fly.toml is read only by Go tests (internal/server/hosting_test.go and
cmd/server/fly_stop_test.go), so go keeps it and the other lists that start
from "**" exclude it.

firmware, watch_worker and infra are self-contained trees and list what they read.
The firmware list is firmware-rust.yml's own pull_request paths, which
check_workflow_path_filters.py keeps in step with the fixtures its tests read.

Usage:
  scripts/ci_areas.py [--list] < changed-files    # one path per line
  scripts/ci_areas.py --all                        # every area on

Default output is one `area=true|false` line per area, for $GITHUB_OUTPUT.
--list prints only the names of areas that run.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_workflow_path_filters import (  # noqa: E402
    ROOT,
    github_path_matches,
    load_workflow,
    workflow_path_lists,
)

# Agent instructions and tooling no CI job reads.
AGENT_CONFIG = [
    "!.agents/**",
    "!.cursor/**",
    "!**/AGENTS.md",
    "!**/CLAUDE.md",
    "!skills-lock.json",
]

# A change to CI itself, or to this mapping, runs everything.
RUN_ALL = [".github/**", "scripts/ci_areas.py", "scripts/check_workflow_path_filters.py"]

STATIC_AREAS: dict[str, list[str]] = {
    # Go tests and coverage, including the America/Denver run on shard 3.
    "go": [
        "**",
        "!infra/**",
        "!docs/**",
        "docs/design/api-contract.md",
        "docs/environment.md",
        "!firmware/rust/**",
        "!frontend/**",
        "frontend/public/**",
        "frontend/src/api/fixtures/**",
        "!ui/**",
        "!shared/**/*.test.ts",
        "!shared/**/*.test.tsx",
        "!deploy/watch-worker/**",
        "!scripts/**",
        "scripts/test-coverage.sh",
        "scripts/go_shards.py",
        "scripts/check_go_test_sleeps.py",
        "scripts/check_go_test_sleeps_test.py",
        "scripts/go_test_sleeps_baseline.json",
        # check_go_test_sleeps.py scans these for unmarked time.sleep calls.
        "scripts/*_test.py",
        "!android-shell/**",
        "android-shell/app.config.js",
        "android-shell/assets/**",
        "!ci/**",
        *AGENT_CONFIG,
    ],
    # Frontend typecheck, lint, and Vitest (UTC and Denver).
    "frontend": [
        "**",
        "!infra/**",
        "!fly.toml",
        "!**/*.go",
        "!go.mod",
        "!go.sum",
        "!cmd/**",
        "!internal/**",
        "!deploy/**",
        "!scripts/**",
        "!docs/**",
        "docs/design/api-contract.md",
        "docs/release-notes/**",
        "!firmware/**",
        "firmware/rust/crates/stockbot-scanner-core/src/**",
        "!Dockerfile",
        "!Dockerfile.grocy-sync",
        "!.dockerignore",
        "!android-shell/**",
        "!ci/**",
        *AGENT_CONFIG,
    ],
    # Playwright against the real server binary and the Vite app.
    "e2e": [
        "**",
        "!infra/**",
        "!fly.toml",
        "!docs/**",
        "!deploy/**",
        "!scripts/**",
        "scripts/ci-browser-setup.sh",
        "!firmware/**",
        "!**/*.md",
        "docs/release-notes/**",
        "!**/*_test.go",
        "!frontend/src/**/*.test.ts",
        "!frontend/src/**/*.test.tsx",
        "!shared/**/*.test.ts",
        "!shared/**/*.test.tsx",
        "!ui/**/*.test.ts",
        "!ui/**/*.test.tsx",
        "!Dockerfile",
        "!Dockerfile.grocy-sync",
        "!.dockerignore",
        "!android-shell/**",
        *AGENT_CONFIG,
    ],
    # Deploy and backup behaviour tests in the shell job. restore-drill builds
    # cmd/backup, so Go changes count.
    "deploy_tests": [
        "**",
        "!infra/**",
        "!fly.toml",
        "!docs/**",
        "!frontend/**",
        "!shared/**",
        "!ui/**",
        "!firmware/**",
        "!**/*_test.go",
        "!android-shell/**",
        "!ci/**",
        *AGENT_CONFIG,
    ],
    # Both container images. The frontend build type-checks frontend/src,
    # tests included, so only shared/ui tests and e2e drop out.
    "docker": [
        "**",
        "!infra/**",
        "!fly.toml",
        "!docs/**",
        "!firmware/**",
        "!scripts/**",
        "!testdata/**",
        "!**/*.md",
        "docs/release-notes/**",
        "!**/*_test.go",
        "!frontend/e2e/**",
        "!shared/**/*.test.ts",
        "!shared/**/*.test.tsx",
        "!ui/**/*.test.ts",
        "!ui/**/*.test.tsx",
        "!deploy/**",
        "deploy/build-host-bundle.sh",
        "deploy/entrypoint.sh",
        "deploy/publish-mode.sh",
        "deploy/runtime-setup.sh",
        "deploy/vapid-env.sh",
        "deploy/systemd/**",
        "!android-shell/**",
        "!ci/**",
        *AGENT_CONFIG,
    ],
    "watch_worker": ["deploy/watch-worker/**", "frontend/.nvmrc"],
    # OpenTofu config for Cloudflare DNS; nothing else reads infra/. The install
    # script is how the infra jobs get a pinned tofu.
    "infra": ["infra/**", "scripts/infra-check.sh", "scripts/install-ci-tool.sh"],
}


def areas(root: Path = ROOT) -> dict[str, list[str]]:
    firmware_paths, _ = workflow_path_lists(load_workflow(root / ".github/workflows/firmware-rust.yml"))
    lists = {**STATIC_AREAS, "firmware": firmware_paths}
    return {name: patterns + RUN_ALL for name, patterns in lists.items()}


def included(patterns: list[str], path: str) -> bool:
    result = False
    for pattern in patterns:
        if pattern.startswith("!"):
            if github_path_matches(pattern[1:], path):
                result = False
        elif github_path_matches(pattern, path):
            result = True
    return result


def affected(changed: list[str], root: Path = ROOT) -> dict[str, bool]:
    return {name: any(included(patterns, f) for f in changed) for name, patterns in areas(root).items()}


def main(argv: list[str]) -> int:
    if "--all" in argv:
        result = {name: True for name in areas()}
    else:
        changed = [line.strip() for line in sys.stdin if line.strip()]
        result = affected(changed)
    if "--list" in argv:
        for name, runs in result.items():
            if runs:
                print(name)
    else:
        for name, runs in result.items():
            print(f"{name}={'true' if runs else 'false'}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
