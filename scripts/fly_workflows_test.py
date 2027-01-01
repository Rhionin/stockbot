#!/usr/bin/env python3
"""Contract tests for the Fly.io deploy, DNS and preflight workflows.

Everything here reads the parsed workflow YAML. Job conditions are evaluated
against made-up event contexts instead of matched as strings, so a rewrite that
keeps the guard working still passes and one that breaks it fails.
"""

from __future__ import annotations

import os
import re
import subprocess
import unittest
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = ROOT / ".github" / "workflows"

FLY_SECRET = "FLY_API_TOKEN"
CF_SECRET = "CLOUDFLARE_DNS_API_TOKEN"


def load(name: str) -> dict[str, Any]:
    return yaml.safe_load((WORKFLOWS / name).read_text(encoding="utf-8"))


def triggers(doc: dict[str, Any]) -> set[str]:
    # YAML 1.1 reads the key `on` as the boolean True.
    on = doc.get("on", doc.get(True))
    if isinstance(on, str):
        return {on}
    return set(on)


class Context(dict):
    """Expression context: anything not set reads as empty, like GitHub's."""

    def __missing__(self, key: str) -> str:
        return ""


def evaluate(expression: str, **ctx: str) -> bool:
    """Evaluate the subset of GitHub expressions the job conditions use (&&, ||, ==, !=)."""
    values = Context({key.replace("__", "."): value for key, value in ctx.items()})
    py = " ".join(str(expression).split())
    py = re.sub(r"\b(?:github|vars|needs|inputs)\.[A-Za-z0-9_.\-]+", lambda m: f"values[{m.group(0)!r}]", py)
    py = py.replace("&&", " and ").replace("||", " or ")
    return bool(eval(py, {"__builtins__": {}}, {"values": values}))  # noqa: S307 - our own workflow text


def secret_sites(doc: dict[str, Any], name: str) -> set[tuple[str, str, str]]:
    """Where `secrets.<name>` appears: (job id, step name or "-", key path inside it)."""
    found: set[tuple[str, str, str]] = set()

    def walk(node: Any, job: str, step: str, path: str) -> None:
        if isinstance(node, dict):
            for key, value in node.items():
                walk(value, job, step, f"{path}.{key}" if path else str(key))
        elif isinstance(node, list):
            for item in node:
                walk(item, job, step, path)
        elif isinstance(node, str) and re.search(rf"secrets\.{name}\b", node):
            found.add((job, step, path))

    for job_id, job in doc["jobs"].items():
        for key, value in job.items():
            if key == "steps":
                for step in value:
                    walk(step, job_id, step.get("name", "-"), "")
            else:
                walk(value, job_id, "-", key)
    return found


def step_named(job: dict[str, Any], name: str) -> dict[str, Any]:
    return next(step for step in job["steps"] if step.get("name") == name)


def run_text(job: dict[str, Any]) -> str:
    return "\n".join(str(step.get("run", "")) for step in job.get("steps", []))


class FlyDeployJobTest(unittest.TestCase):
    ci = load("ci.yml")
    job = ci["jobs"]["fly-deploy"]

    base = {
        "github__event_name": "push",
        "github__ref": "refs/heads/master",
        "github__repository": "Rhionin/stockbot",
        "vars__FLY_DEPLOY_ENABLED": "true",
        "needs__docker-publish__outputs__publish": "true",
    }

    def runs(self, **override: str) -> bool:
        return evaluate(self.job["if"], **{**self.base, **override})

    def test_runs_for_a_tip_push_to_master_when_the_variable_is_true(self) -> None:
        self.assertTrue(self.runs())

    def test_stays_inert_unless_the_variable_is_exactly_true(self) -> None:
        for value in ("false", "", "1", "yes", "off"):
            self.assertFalse(self.runs(vars__FLY_DEPLOY_ENABLED=value), repr(value))

    def test_never_runs_for_pull_requests(self) -> None:
        self.assertFalse(self.runs(github__event_name="pull_request", github__ref="refs/pull/7/merge"))
        # Even a pull request that somehow looked like master with the variable on.
        self.assertFalse(self.runs(github__event_name="pull_request"))

    def test_never_runs_off_master_or_for_a_fork(self) -> None:
        self.assertFalse(self.runs(github__ref="refs/heads/claude/954-fly"))
        self.assertFalse(self.runs(github__repository="someone/stockbot"))
        self.assertFalse(self.runs(github__event_name="workflow_dispatch"))

    def test_skips_a_commit_that_is_no_longer_the_tip(self) -> None:
        self.assertFalse(self.runs(**{"needs__docker-publish__outputs__publish": "false"}))
        self.assertFalse(self.runs(**{"needs__docker-publish__outputs__publish": ""}))

    def test_runs_after_the_publish_job_and_reads_its_tip_answer(self) -> None:
        self.assertEqual(self.job["needs"], "docker-publish")
        publish = self.ci["jobs"]["docker-publish"]
        self.assertEqual(publish["outputs"]["publish"], "${{ steps.moving.outputs.publish }}")
        moving = next(s for s in publish["steps"] if s.get("id") == "moving")
        self.assertEqual(moving["run"], "bash scripts/publish-moving-tags.sh")

    def test_the_pi_deploy_hook_still_runs_without_the_fly_variable(self) -> None:
        hook = step_named(self.ci["jobs"]["docker-publish"], "Ask the Stockbot host to deploy")
        self.assertNotIn("FLY_DEPLOY_ENABLED", hook["if"])
        self.assertTrue(evaluate(hook["if"].replace("steps.moving.outputs.publish", "needs.x.publish"),
                                 github__ref="refs/heads/master", needs__x__publish="true"))
        self.assertNotIn("fly", hook["run"].lower())

    def test_deploys_the_published_sha_through_the_checked_script(self) -> None:
        deploy = step_named(self.job, "Deploy the image to Fly.io")
        self.assertEqual(deploy["run"], 'bash scripts/fly-deploy.sh "$GITHUB_SHA"')

    def test_the_token_reaches_only_the_deploy_step(self) -> None:
        self.assertEqual(
            secret_sites(self.ci, FLY_SECRET),
            {("fly-deploy", "Deploy the image to Fly.io", f"env.{FLY_SECRET}")},
        )

    def test_the_job_holds_only_read_access(self) -> None:
        self.assertEqual(self.job["permissions"], {"contents": "read"})


class FlyRollbackWorkflowTest(unittest.TestCase):
    doc = load("fly-rollback.yml")
    job = doc["jobs"]["rollback"]

    def test_is_manual_only_and_takes_a_required_sha(self) -> None:
        self.assertEqual(triggers(self.doc), {"workflow_dispatch"})
        sha = self.doc.get("on", self.doc.get(True))["workflow_dispatch"]["inputs"]["sha"]
        self.assertTrue(sha["required"])
        self.assertEqual(sha["type"], "string")

    def test_respects_the_same_switch_and_only_runs_from_master_of_this_repo(self) -> None:
        base = {
            "github__repository": "Rhionin/stockbot",
            "github__ref": "refs/heads/master",
            "vars__FLY_DEPLOY_ENABLED": "true",
        }
        self.assertTrue(evaluate(self.job["if"], **base))
        for override in (
            {"vars__FLY_DEPLOY_ENABLED": "false"},
            {"github__ref": "refs/heads/claude/954-fly"},
            {"github__repository": "someone/stockbot"},
        ):
            self.assertFalse(evaluate(self.job["if"], **{**base, **override}), override)

    def check_sha(self, sha: str) -> subprocess.CompletedProcess[str]:
        script = step_named(self.job, "Check the sha")["run"]
        return subprocess.run(
            ["bash", "-c", script], env={**os.environ, "SHA": sha}, capture_output=True, text=True, check=False
        )

    def test_the_sha_check_accepts_only_a_full_lowercase_hex_sha(self) -> None:
        self.assertEqual(self.check_sha("0123456789abcdef0123456789abcdef01234567").returncode, 0)
        for bad in ("", "abc123", "master", "0123456789ABCDEF0123456789abcdef01234567",
                    "0123456789abcdef0123456789abcdef012345678", "$(id)", "--app evil",
                    "0123456789abcdef0123456789abcdef0123456\n7"):
            result = self.check_sha(bad)
            self.assertNotEqual(result.returncode, 0, repr(bad))
            self.assertIn("40-character", result.stdout)

    def test_the_sha_is_checked_before_anything_else_and_reaches_the_script_through_env(self) -> None:
        self.assertEqual(self.job["steps"][0]["name"], "Check the sha")
        deploy = step_named(self.job, "Deploy the image to Fly.io")
        self.assertEqual(deploy["run"], 'bash scripts/fly-deploy.sh "$SHA"')
        self.assertEqual(deploy["env"]["SHA"], "${{ inputs.sha }}")
        self.assertNotIn("inputs.sha", run_text(self.job))

    def test_the_token_reaches_only_the_deploy_step(self) -> None:
        self.assertEqual(
            secret_sites(self.doc, FLY_SECRET),
            {("rollback", "Deploy the image to Fly.io", f"env.{FLY_SECRET}")},
        )

    def test_shares_the_deploy_queue_without_cancelling_a_running_deploy(self) -> None:
        self.assertEqual(self.job["concurrency"]["group"], FlyDeployJobTest.job["concurrency"]["group"])
        self.assertFalse(self.job["concurrency"]["cancel-in-progress"])


class DnsWorkflowTest(unittest.TestCase):
    ci = load("ci.yml")
    apply = load("infra-apply.yml")

    def test_apply_has_no_pull_request_trigger_and_is_manual_only(self) -> None:
        self.assertEqual(triggers(self.apply), {"workflow_dispatch"})

    def test_no_workflow_uses_pull_request_target(self) -> None:
        for path in WORKFLOWS.glob("*.yml"):
            self.assertNotIn("pull_request_target", triggers(yaml.safe_load(path.read_text(encoding="utf-8"))), path.name)

    def test_apply_target_is_a_choice_of_tunnel_or_fly(self) -> None:
        target = self.apply.get("on", self.apply.get(True))["workflow_dispatch"]["inputs"]["target"]
        self.assertEqual(target["type"], "choice")
        self.assertEqual(target["options"], ["tunnel", "fly"])
        self.assertTrue(target["required"])
        env = self.apply["jobs"]["apply"]["env"]
        self.assertEqual(env["TF_VAR_target"], "${{ inputs.target }}")

    def test_apply_only_runs_from_master_of_this_repo(self) -> None:
        job_if = self.apply["jobs"]["apply"]["if"]
        self.assertTrue(evaluate(job_if, github__repository="Rhionin/stockbot", github__ref="refs/heads/master"))
        self.assertFalse(evaluate(job_if, github__repository="Rhionin/stockbot", github__ref="refs/heads/claude/954-fly"))
        self.assertFalse(evaluate(job_if, github__repository="someone/stockbot", github__ref="refs/heads/master"))

    def test_apply_takes_ids_from_repo_variables_and_the_token_only_in_its_last_step(self) -> None:
        env = self.apply["jobs"]["apply"]["env"]
        for key, var in (("TF_VAR_tunnel_id", "CLOUDFLARE_TUNNEL_ID"),
                         ("TF_VAR_stockbot_record_id", "CLOUDFLARE_STOCKBOT_RECORD_ID")):
            self.assertEqual(env[key], "${{ vars.%s }}" % var)
        self.assertEqual(
            secret_sites(self.apply, CF_SECRET),
            {("apply", "Plan and apply", "env.CLOUDFLARE_API_TOKEN")},
        )

    def test_apply_passes_the_fly_hostname_and_ownership_record_from_repo_variables(self) -> None:
        env = self.apply["jobs"]["apply"]["env"]
        for key, var in (("TF_VAR_fly_hostname", "CLOUDFLARE_FLY_HOSTNAME"),
                         ("TF_VAR_fly_ownership_value", "CLOUDFLARE_FLY_OWNERSHIP_VALUE"),
                         ("TF_VAR_fly_ownership_record_id", "CLOUDFLARE_FLY_OWNERSHIP_RECORD_ID")):
            self.assertEqual(env[key], "${{ vars.%s }}" % var)

    def check_variables(self, **env: str) -> subprocess.CompletedProcess[str]:
        script = step_named(self.apply["jobs"]["apply"], "Check the repo variables")["run"]
        base = {"PATH": os.environ["PATH"], "TF_VAR_tunnel_id": "tun", "TF_VAR_stockbot_record_id": "rec"}
        return subprocess.run(["bash", "-c", script], env={**base, **env}, capture_output=True, text=True)

    def test_a_fly_run_stops_before_planning_without_the_fly_hostname(self) -> None:
        # Without it the plan would repoint the live record at a default host.
        refused = self.check_variables(TF_VAR_target="fly", TF_VAR_fly_hostname="")
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("CLOUDFLARE_FLY_HOSTNAME", refused.stdout)
        self.assertEqual(self.check_variables(TF_VAR_target="fly", TF_VAR_fly_hostname="abc.app.fly.dev").returncode, 0)
        self.assertEqual(self.check_variables(TF_VAR_target="tunnel", TF_VAR_fly_hostname="").returncode, 0)

    def test_ci_never_applies(self) -> None:
        for job_id, job in self.ci["jobs"].items():
            self.assertNotRegex(run_text(job), r"tofu\s+apply|terraform\s+apply", job_id)

    def test_no_ci_job_receives_the_dns_token(self) -> None:
        # Pull request runs use the branch's own workflow file, so a token there
        # could be read by any same-repo branch. Plans run from master only.
        self.assertEqual(secret_sites(self.ci, CF_SECRET), set())

    def test_apply_plans_only_unless_apply_is_ticked(self) -> None:
        inputs = self.apply.get("on", self.apply.get(True))["workflow_dispatch"]["inputs"]
        self.assertEqual(inputs["apply"]["type"], "boolean")
        self.assertIs(inputs["apply"]["default"], False)
        self.assertEqual(self.apply["jobs"]["apply"]["env"]["APPLY"], "${{ inputs.apply }}")
        script = step_named(self.apply["jobs"]["apply"], "Plan and apply")["run"]
        guard = script.index('if [ "$APPLY" != "true" ]')
        self.assertLess(script.index("tofu plan"), guard)
        self.assertLess(guard, script.index("tofu apply"))

    def test_infra_checks_run_the_repo_script_for_the_infra_area_only(self) -> None:
        job = self.ci["jobs"]["infra"]
        self.assertEqual(job["if"], "needs.changes.outputs.infra == 'true'")
        self.assertIn("bash scripts/infra-check.sh", run_text(job))
        self.assertIn("scripts/install-ci-tool.sh tofu", run_text(job))
        self.assertEqual(self.ci["jobs"]["changes"]["outputs"]["infra"], "${{ steps.areas.outputs.infra }}")


class PreflightWorkflowTest(unittest.TestCase):
    doc = load("fly-cloudflare-preflight.yml")
    job = doc["jobs"]["preflight"]

    def test_is_manual_only_from_master_of_this_repo(self) -> None:
        self.assertEqual(triggers(self.doc), {"workflow_dispatch"})
        self.assertTrue(evaluate(self.job["if"], github__repository="Rhionin/stockbot", github__ref="refs/heads/master"))
        self.assertFalse(evaluate(self.job["if"], github__repository="Rhionin/stockbot", github__ref="refs/heads/x"))
        self.assertFalse(evaluate(self.job["if"], github__repository="someone/stockbot", github__ref="refs/heads/master"))

    def test_both_tokens_reach_only_the_step_that_checks_them(self) -> None:
        step = "Check the Fly and Cloudflare tokens"
        self.assertEqual(secret_sites(self.doc, FLY_SECRET), {("preflight", step, f"env.{FLY_SECRET}")})
        self.assertEqual(secret_sites(self.doc, CF_SECRET), {("preflight", step, f"env.{CF_SECRET}")})
        self.assertEqual(step_named(self.job, step)["run"], "bash scripts/preflight-fly-cloudflare.sh")


class LeastPrivilegeTest(unittest.TestCase):
    NEW = ("fly-rollback.yml", "infra-apply.yml", "fly-cloudflare-preflight.yml")

    def test_new_workflows_grant_nothing_at_the_top_and_read_only_per_job(self) -> None:
        for name in self.NEW:
            doc = load(name)
            self.assertEqual(doc["permissions"], {}, name)
            for job_id, job in doc["jobs"].items():
                self.assertEqual(job["permissions"], {"contents": "read"}, f"{name}:{job_id}")

    def test_new_ci_jobs_grant_only_contents_read(self) -> None:
        for job_id in ("fly-deploy", "infra"):
            self.assertEqual(load("ci.yml")["jobs"][job_id]["permissions"], {"contents": "read"}, job_id)

    def test_new_jobs_use_no_third_party_action_and_no_unpinned_download(self) -> None:
        jobs = [load("ci.yml")["jobs"][j] for j in ("fly-deploy", "infra")]
        jobs += [job for name in self.NEW for job in load(name)["jobs"].values()]
        for job in jobs:
            for step in job["steps"]:
                uses = step.get("uses", "")
                if uses:
                    owner = uses.split("/")[0]
                    self.assertTrue(owner == "actions" or re.search(r"@[0-9a-f]{40}$", uses), uses)
                self.assertNotRegex(str(step.get("run", "")), r"install\.sh|\|\s*(ba)?sh\b")

    def test_flyctl_and_tofu_are_pinned_by_checksum(self) -> None:
        text = (ROOT / "scripts" / "install-ci-tool.sh").read_text(encoding="utf-8")
        for tool in ("FLYCTL", "TOFU"):
            self.assertRegex(text, rf"(?m)^{tool}_VERSION=\d+\.\d+\.\d+$")
            self.assertRegex(text, rf"(?m)^{tool}_SHA256=[0-9a-f]{{64}}$")
        self.assertIn("sha256sum --check", text)
        # infra/cloudflare/versions.tf requires ~> 1.10.0.
        self.assertRegex(text, r"(?m)^TOFU_VERSION=1\.10\.\d+$")

    def test_release_still_passes_secrets_to_the_ci_workflow_it_calls(self) -> None:
        validate = load("release.yml")["jobs"]["validate"]
        self.assertEqual(validate["secrets"], "inherit")
        self.assertNotIn("with", validate)


if __name__ == "__main__":
    unittest.main()
