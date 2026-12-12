#!/usr/bin/env python3
"""Keep the e2e runner image, the Playwright lockfile pin and ci.yml in step.

The image carries the browser and its system libraries so CI never downloads
OS packages at run time. A stale image would run tests against a browser build
that does not match @playwright/test, so drift fails CI instead.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parent.parent
DOCKERFILE = ROOT / "ci/e2e-runner.Dockerfile"
LOCKFILE = ROOT / "frontend/package-lock.json"
CI_PATH = ROOT / ".github/workflows/ci.yml"

IMAGE_REPO = "ghcr.io/rhionin/stockbot-e2e"
FROM_RE = re.compile(
    r"^FROM mcr\.microsoft\.com/playwright:v(?P<version>\d+\.\d+\.\d+)-noble@sha256:(?P<digest>[0-9a-f]{64})\s*$",
    re.M,
)
PINNED_RE = re.compile(rf"^{re.escape(IMAGE_REPO)}@sha256:[0-9a-f]{{64}}$")
# Steps the image replaces. Keeping any of them would still hit a live mirror.
REPLACED_STEPS = ("ci-browser-setup.sh", "playwright install")
E2E_JOBS = ("e2e-shard", "denver")


def dockerfile_pin(text: str) -> tuple[str, str]:
    match = FROM_RE.search(text)
    if not match:
        raise ValueError(
            "ci/e2e-runner.Dockerfile must start from mcr.microsoft.com/playwright:v<version>-noble@sha256:<digest>"
        )
    return match["version"], match["digest"]


def lockfile_playwright(text: str) -> str:
    packages = json.loads(text).get("packages", {})
    entry = packages.get("node_modules/@playwright/test")
    if not entry or "version" not in entry:
        raise ValueError("frontend/package-lock.json has no @playwright/test entry")
    return str(entry["version"])


def check(dockerfile: str, lockfile: str, workflow: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    try:
        version, _ = dockerfile_pin(dockerfile)
        locked = lockfile_playwright(lockfile)
    except ValueError as err:
        return [str(err)]
    if version != locked:
        errors.append(
            f"ci/e2e-runner.Dockerfile uses Playwright {version} but frontend/package-lock.json has {locked}; "
            "bump the image (docs/ci-e2e-image.md)"
        )
    for job_id in E2E_JOBS:
        job = workflow.get("jobs", {}).get(job_id)
        if job is None:
            errors.append(f"ci.yml has no {job_id} job")
            continue
        container = job.get("container")
        image = container.get("image") if isinstance(container, dict) else container
        if image is None:
            # Not migrated yet: the job installs browsers itself.
            continue
        if not isinstance(image, str) or not PINNED_RE.match(image):
            errors.append(f"{job_id}: container image must be {IMAGE_REPO}@sha256:<digest>, got {image!r}")
        for step in job.get("steps", []):
            command = step.get("run", "")
            if any(marker in command for marker in REPLACED_STEPS):
                errors.append(f"{job_id}: step {step.get('name')!r} still installs packages inside the image")
            if "actions/cache" in step.get("uses", "") and "ms-playwright" in str(step.get("with", {})):
                errors.append(f"{job_id}: step {step.get('name')!r} caches browsers the image already holds")
    return errors


def main() -> int:
    workflow = yaml.safe_load(CI_PATH.read_text())
    errors = check(DOCKERFILE.read_text(), LOCKFILE.read_text(), workflow)
    for error in errors:
        print(f"error: {error}", file=sys.stderr)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
