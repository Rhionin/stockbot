#!/usr/bin/env python3
"""Every Buildx setup in the workflows must pull through mirror.gcr.io, not Docker Hub.

Docker Hub rate-limits shared CI runners. A Buildx step without these settings
pulls BuildKit and the Dockerfiles' base images from docker.io directly.
"""

from __future__ import annotations

import sys
from pathlib import Path

import yaml

WORKFLOWS = Path(__file__).resolve().parent.parent / ".github" / "workflows"
MIRROR = "mirror.gcr.io"
BUILDKIT_IMAGE = f"image={MIRROR}/moby/buildkit:"


class MirrorError(Exception):
    pass


def buildx_steps(workflow: dict):
    for job_id, job in (workflow.get("jobs") or {}).items():
        for step in job.get("steps") or []:
            if str(step.get("uses", "")).startswith("docker/setup-buildx-action@"):
                yield job_id, step


def check_step(where: str, step: dict) -> None:
    opts = step.get("with") or {}
    if not str(opts.get("driver-opts", "")).startswith(BUILDKIT_IMAGE):
        raise MirrorError(f"{where}: Buildx must run BuildKit from {MIRROR} (driver-opts)")
    config = str(opts.get("buildkitd-config-inline", ""))
    if '[registry."docker.io"]' not in config or f'"{MIRROR}"' not in config:
        raise MirrorError(f"{where}: Buildx must mirror docker.io through {MIRROR}")


def validate(paths: list[Path]) -> int:
    count = 0
    for path in paths:
        workflow = yaml.safe_load(path.read_text())
        for job_id, step in buildx_steps(workflow):
            check_step(f"{path.name} job {job_id}", step)
            count += 1
    return count


def main() -> int:
    try:
        count = validate(sorted(WORKFLOWS.glob("*.yml")))
    except MirrorError as err:
        print(err, file=sys.stderr)
        return 1
    if count == 0:
        print("no Buildx steps found; the check would pass vacuously", file=sys.stderr)
        return 1
    print(f"registry mirror ok: {count} Buildx steps")
    return 0


if __name__ == "__main__":
    sys.exit(main())
