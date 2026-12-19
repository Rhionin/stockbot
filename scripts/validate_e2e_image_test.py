#!/usr/bin/env python3
"""Lock the e2e image contract with fixtures where each guarded case would otherwise pass."""

import json
import unittest

import validate_e2e_image as v

DIGEST = "a" * 64
DOCKERFILE = f"FROM mcr.microsoft.com/playwright:v1.65.2-noble@sha256:{DIGEST}\nRUN true\n"
LOCK = json.dumps({"packages": {"node_modules/@playwright/test": {"version": "1.65.2"}}})
PINNED = f"{v.IMAGE_REPO}@sha256:{DIGEST}"


def workflow(shard=None, denver=None):
    return {"jobs": {
        "e2e-shard": shard or {"steps": [{"name": "Install", "run": "bash ../scripts/ci-browser-setup.sh chromium"}]},
        "denver": denver or {"steps": [{"name": "Install", "run": "bash ../scripts/ci-browser-setup.sh chromium"}]},
    }}


def migrated(image=PINNED, steps=None):
    return {"container": {"image": image}, "steps": steps or [{"name": "Run", "run": "npx playwright test"}]}


class ValidateE2EImageTests(unittest.TestCase):
    def test_current_repository_state_passes(self):
        self.assertEqual(v.main(), 0)

    def test_unmigrated_jobs_are_allowed_until_the_image_is_pinned(self):
        self.assertEqual(v.check(DOCKERFILE, LOCK, workflow()), [])

    def test_migrated_jobs_with_a_pinned_image_pass(self):
        self.assertEqual(v.check(DOCKERFILE, LOCK, workflow(migrated(), migrated())), [])

    def test_playwright_version_drift_fails(self):
        lock = json.dumps({"packages": {"node_modules/@playwright/test": {"version": "1.66.0"}}})
        errors = v.check(DOCKERFILE, lock, workflow(migrated(), migrated()))
        self.assertEqual(len(errors), 1)
        self.assertIn("1.65.2", errors[0])
        self.assertIn("1.66.0", errors[0])

    def test_unpinned_image_references_fail(self):
        for image in (f"{v.IMAGE_REPO}:playwright-1.65.2", f"{v.IMAGE_REPO}:latest", f"{v.IMAGE_REPO}@sha256:abc",
                      f"ghcr.io/other/e2e@sha256:{DIGEST}"):
            with self.subTest(image=image):
                errors = v.check(DOCKERFILE, LOCK, workflow(migrated(image), migrated()))
                self.assertEqual(len(errors), 1, errors)
                self.assertIn("e2e-shard", errors[0])

    def test_dockerfile_base_must_be_version_and_digest_pinned(self):
        for text in ("FROM mcr.microsoft.com/playwright:v1.65.2-noble\n",
                     f"FROM mcr.microsoft.com/playwright:latest@sha256:{DIGEST}\n",
                     f"FROM ubuntu:24.04@sha256:{DIGEST}\n"):
            with self.subTest(text=text):
                self.assertEqual(len(v.check(text, LOCK, workflow())), 1)

    def test_migrated_jobs_may_not_keep_live_package_installs(self):
        for command in ("bash ../scripts/ci-browser-setup.sh poppler", "npx playwright install chromium"):
            with self.subTest(command=command):
                steps = [{"name": "Install Poppler", "run": command}]
                errors = v.check(DOCKERFILE, LOCK, workflow(migrated(steps=steps), migrated()))
                self.assertEqual(len(errors), 1, errors)
                self.assertIn("still installs packages", errors[0])

    def test_migrated_jobs_may_not_cache_the_browsers_the_image_holds(self):
        steps = [{"name": "Cache", "uses": "actions/cache@v6", "with": {"path": "~/.cache/ms-playwright"}}]
        errors = v.check(DOCKERFILE, LOCK, workflow(migrated(steps=steps), migrated()))
        self.assertEqual(len(errors), 1)

    def test_a_missing_e2e_job_fails(self):
        self.assertEqual(len(v.check(DOCKERFILE, LOCK, {"jobs": {"e2e-shard": migrated()}})), 1)

    def test_the_publish_workflow_reads_the_same_version_as_the_validator(self):
        import re
        import yaml
        text = (v.ROOT / ".github/workflows/e2e-image.yml").read_text()
        command = yaml.safe_load(text)["jobs"]["publish"]["steps"][1]["run"]
        sed = re.search(r"sed -n '([^']+)'", command)
        self.assertIsNotNone(sed)
        match = re.match(r"s/(.*)/(.*)/p$", sed.group(1))
        pattern = match.group(1).replace(r"\/", "/").replace(r"\([0-9.]*\)", r"([0-9.]*)")
        line = v.DOCKERFILE.read_text().splitlines()
        found = [re.match(pattern, ln) for ln in line if re.match(pattern, ln)]
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0].group(1), v.dockerfile_pin(v.DOCKERFILE.read_text())[0])


if __name__ == "__main__":
    unittest.main()
