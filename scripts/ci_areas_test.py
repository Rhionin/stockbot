#!/usr/bin/env python3
"""Tests for scripts/ci_areas.py.

The cross-tree cases are the locks: each names a file another area's tests
read. Dropping the re-include line for it in ci_areas.py fails that case.
"""

from __future__ import annotations

import re
import subprocess
import sys
import unittest
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ci_areas  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
ALL = {"go", "frontend", "e2e", "deploy_tests", "docker", "watch_worker", "firmware", "infra"}
UNLISTED = ALL - {"watch_worker", "firmware", "infra"}


def running(*files: str) -> set[str]:
    return {name for name, runs in ci_areas.affected(list(files)).items() if runs}


class CiAreasTest(unittest.TestCase):
    def test_docs_and_agent_config_run_nothing(self) -> None:
        self.assertEqual(running("docs/api/errors.md", "AGENTS.md", "internal/AGENTS.md"), set())
        self.assertEqual(running(".agents/skills/x/SKILL.md", ".cursor/rules/a.mdc", "skills-lock.json"), set())

    def test_an_unlisted_path_runs_every_starting_from_everything_area(self) -> None:
        self.assertEqual(running("eslint.config.mjs"), UNLISTED)
        self.assertEqual(running("brand-new-dir/thing.txt"), UNLISTED)

    def test_android_shell_runs_only_its_own_workflow(self) -> None:
        self.assertEqual(running("android-shell/src/App.tsx", "android-shell/package.json"), set())

    def test_android_launcher_icons_are_read_by_the_go_brand_test(self) -> None:
        self.assertEqual(running("android-shell/app.config.js"), {"go"})
        self.assertEqual(running("android-shell/assets/icon.png"), {"go"})

    def test_ci_changes_run_everything(self) -> None:
        self.assertEqual(running(".github/workflows/ci.yml"), ALL)
        self.assertEqual(running("scripts/ci_areas.py"), ALL)

    def test_frontend_source_skips_go_and_deploy(self) -> None:
        self.assertEqual(running("frontend/src/App.tsx"), {"frontend", "e2e", "docker"})

    def test_unit_test_files_skip_e2e_and_images(self) -> None:
        self.assertEqual(running("internal/scan/commit_test.go"), {"go"})
        self.assertEqual(running("shared/contract.test.ts"), {"frontend"})

    def test_go_reads_shared_contract_and_frontend_fixtures(self) -> None:
        for path in (
            "shared/contract.ts",
            "shared/types.ts",
            "shared/generated/api.ts",
            "frontend/src/api/fixtures/pi-sync-snapshot.json",
            "frontend/public/sw.js",
        ):
            self.assertIn("go", running(path), path)

    def test_sentry_envelope_fixture_runs_go_and_vitest(self) -> None:
        got = running("shared/fixtures/sentry-browser-transaction.envelope")
        self.assertLessEqual({"go", "frontend"}, got)

    def test_go_and_vitest_read_the_api_contract_doc(self) -> None:
        self.assertEqual(running("docs/design/api-contract.md"), {"go", "frontend"})

    def test_go_reads_the_environment_reference(self) -> None:
        self.assertEqual(running("docs/environment.md"), {"go"})

    def test_vitest_reads_scanner_core_source(self) -> None:
        got = running("firmware/rust/crates/stockbot-scanner-core/src/setup_network.rs")
        self.assertEqual(got, {"firmware", "frontend"})
        self.assertEqual(running("firmware/rust/crates/stockbot-scanner-esp/src/main.rs"), {"firmware"})

    def test_go_reads_firmware_vectors(self) -> None:
        self.assertEqual(running("firmware/test/vectors/ota_manifest_v1.json"), {"firmware", "go"})

    def test_go_reads_deploy_files(self) -> None:
        got = running("deploy/systemd/pantry-backup.sh")
        self.assertEqual(got, {"go", "deploy_tests", "docker"})
        self.assertEqual(running("deploy/README.md"), {"go", "deploy_tests"})

    def test_caddyfile_and_entrypoint_reach_their_tests(self) -> None:
        # The Go header test parses Caddyfile.tunnel; the image copies entrypoint.sh.
        self.assertIn("go", running("deploy/Caddyfile.tunnel"))
        self.assertEqual(running("deploy/entrypoint.sh"), {"go", "deploy_tests", "docker"})

    def test_fly_toml_runs_only_the_go_test_that_reads_it(self) -> None:
        # Go tests (hosting_test.go, cmd/server/fly_stop_test.go) parse it; no other job reads it, and
        # the OpenTofu checks have nothing to do with the Fly app config.
        self.assertEqual(running("fly.toml"), {"go"})
        self.assertEqual(running("docs/ops/fly-cutover.md"), set())

    def test_release_notes_run_the_format_check_and_the_image_build(self) -> None:
        self.assertEqual(running("docs/release-notes/2026-10-25.md"), {"frontend", "e2e", "docker"})

    def test_infra_changes_run_only_the_infra_check(self) -> None:
        self.assertEqual(running("infra/cloudflare/main.tf", "infra/cloudflare/README.md"), {"infra"})
        self.assertEqual(running("infra/cloudflare/modules/dns/tests/dns.tftest.hcl"), {"infra"})
        self.assertIn("infra", running("scripts/infra-check.sh"))
        self.assertNotIn("infra", running("internal/server/app.go"))
        self.assertNotIn("infra", running("fly.toml"))

    def test_the_pinned_tool_installer_runs_the_infra_jobs_that_use_it(self) -> None:
        self.assertIn("infra", running("scripts/install-ci-tool.sh"))

    def test_watch_worker_is_self_contained(self) -> None:
        self.assertEqual(running("deploy/watch-worker/src/index.ts"), {"watch_worker", "deploy_tests"})
        self.assertIn("watch_worker", running("frontend/.nvmrc"))

    def test_shared_fixtures_run_every_reader(self) -> None:
        self.assertEqual(running("testdata/scenarios/a.trace.json"), {"go", "frontend", "e2e", "deploy_tests", "firmware"})

    def test_contract_fixtures_run_the_frontend_fake_backend_tests(self) -> None:
        self.assertIn("frontend", running("testdata/contract/scan-batch-commit-partial.json"))

    def test_browser_setup_script_runs_e2e(self) -> None:
        self.assertIn("e2e", running("scripts/ci-browser-setup.sh"))

    def test_e2e_image_dockerfile_runs_only_e2e(self) -> None:
        # The image feeds the browser jobs alone; the other gated jobs never read ci/.
        self.assertEqual(running("ci/e2e-runner.Dockerfile"), {"e2e"})

    def test_publish_script_runs_the_shell_script_tests(self) -> None:
        self.assertIn("deploy_tests", running("scripts/publish-moving-tags.sh"))
        self.assertIn("deploy_tests", running("scripts/publish-moving-tags_test.sh"))

    def test_coverage_script_runs_go(self) -> None:
        self.assertIn("go", running("scripts/test-coverage.sh"))
        self.assertIn("go", running("scripts/go_shards.py"))
        self.assertNotIn("go", running("scripts/wait-for-checks.sh"))

    def test_go_test_guardrail_files_run_go(self) -> None:
        for path in (
            "scripts/check_go_test_sleeps.py",
            "scripts/check_go_test_sleeps_test.py",
            "scripts/go_test_sleeps_baseline.json",
            "scripts/foreman_janitor_test.py",
        ):
            self.assertIn("go", running(path))

    def test_every_script_a_gated_job_runs_is_in_its_area(self) -> None:
        # A job gated on an area must run when a script it calls changes.
        ci = yaml.safe_load((ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))
        checked = 0
        for job_id, job in ci["jobs"].items():
            gates = set(re.findall(r"needs\.changes\.outputs\.(\w+)", str(job.get("if", ""))))
            if not gates:
                continue
            text = yaml.safe_dump(job.get("steps", []))
            for script in set(re.findall(r"(?:\.\./)?scripts/[A-Za-z0-9_.-]+", text)):
                path = script.removeprefix("../")
                runs = gates & running(path)
                self.assertTrue(runs, f"{job_id} runs {path}, but a change to it runs none of {sorted(gates)}")
                checked += 1
        self.assertGreater(checked, 0)

    def test_firmware_list_is_the_firmware_workflow_filter(self) -> None:
        self.assertIn("firmware/rust/**", ci_areas.areas()["firmware"])

    def test_flash_bundle_and_helper_changes_run_firmware_checks(self) -> None:
        for path in ("scripts/firmware_bundle.py", "firmware/artifact.ps1", "firmware/test_artifact_ps1.ps1"):
            with self.subTest(path=path):
                self.assertIn("firmware", running(path))

    def test_every_literal_path_exists(self) -> None:
        # A re-include that names a moved or deleted file is a silent false
        # negative. The firmware list belongs to firmware-rust.yml, which names
        # planned OTA paths (firmware/VERSION, firmware/keys/) on purpose.
        for name, patterns in ci_areas.STATIC_AREAS.items():
            for pattern in patterns + ci_areas.RUN_ALL:
                literal = pattern.lstrip("!")
                if any(ch in literal for ch in "*?[") or literal in {"frontend/.nvmrc"}:
                    continue
                self.assertTrue((ROOT / literal).exists(), f"{name}: {pattern} names no file")

    def test_cli_output(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(ROOT / "scripts/ci_areas.py")],
            input="frontend/src/App.tsx\n",
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("e2e=true", proc.stdout.splitlines())
        self.assertIn("go=false", proc.stdout.splitlines())
        listed = subprocess.run(
            [sys.executable, str(ROOT / "scripts/ci_areas.py"), "--all", "--list"],
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertEqual(set(listed.stdout.split()), ALL)


if __name__ == "__main__":
    unittest.main()
