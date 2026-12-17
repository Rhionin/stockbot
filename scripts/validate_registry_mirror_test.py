#!/usr/bin/env python3
"""The committed workflows pull through the mirror, and a step that doesn't is refused."""

from __future__ import annotations

import copy
import unittest

import yaml

from validate_registry_mirror import WORKFLOWS, MirrorError, buildx_steps, check_step, validate


def first_buildx_step(name: str) -> dict:
    workflow = yaml.safe_load((WORKFLOWS / name).read_text())
    for _, step in buildx_steps(workflow):
        return step
    raise AssertionError(f"{name} has no Buildx step")


class RegistryMirrorTests(unittest.TestCase):
    def test_committed_workflows_pass(self) -> None:
        self.assertGreaterEqual(validate(sorted(WORKFLOWS.glob("*.yml"))), 3)

    def test_image_publish_step_without_mirror_is_refused(self) -> None:
        step = copy.deepcopy(first_buildx_step("ci.yml"))
        del step["with"]
        with self.assertRaises(MirrorError):
            check_step("ci.yml", step)

    def test_buildkit_from_docker_hub_is_refused(self) -> None:
        step = copy.deepcopy(first_buildx_step("ci.yml"))
        step["with"]["driver-opts"] = "image=moby/buildkit:buildx-stable-1"
        with self.assertRaisesRegex(MirrorError, "BuildKit"):
            check_step("ci.yml", step)

    def test_base_images_without_docker_io_mirror_are_refused(self) -> None:
        step = copy.deepcopy(first_buildx_step("e2e-image.yml"))
        step["with"]["buildkitd-config-inline"] = "[registry.\"ghcr.io\"]\n  mirrors = [\"mirror.gcr.io\"]\n"
        with self.assertRaisesRegex(MirrorError, "docker.io"):
            check_step("e2e-image.yml", step)


if __name__ == "__main__":
    unittest.main()
