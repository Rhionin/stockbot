#!/usr/bin/env python3
"""Collect CI browser/Poppler setup outcomes from GitHub Actions and report them.

Read-only: the GitHub API is the only source. Job logs are parsed in memory and
only derived fields (records, booleans, timings, links) are stored or published.
Nothing from an inspected branch is ever checked out or executed.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import re
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

WORKFLOW = "ci.yml"
API = "https://api.github.com"

# Keep these in step with scripts/ci-browser-setup.sh; the tests compare them.
DNS_RE = re.compile(r"Temporary failure resolving|Could not resolve (host|proxy)|EAI_AGAIN", re.I)
PERMANENT_RE = re.compile(
    r"Unable to locate package|Hash Sum mismatch|not signed|NO_PUBKEY|does not have a Release file|"
    r"403 Forbidden|404 Not Found|EACCES|ENOSPC|Permission denied|No space left on device",
    re.I,
)
TRANSIENT_RE = re.compile(
    r"Connection timed out|Connection failed|Could not connect|Connection reset|Unable to fetch some archives", re.I
)
CANCEL_STATUSES = {130, 137, 143}
TIMEOUT_STATUS = 124
EPISODE_GAP = dt.timedelta(minutes=60)
MIN_P95_SAMPLES = 20
LISTED_LIMIT = 200
SAVE_EVERY = 20

STEP_MODES = {
    "Install Poppler (pdftoppm for print ruler e2e)": "poppler",
    "Install Playwright browsers": "chromium",
    "Install Playwright browser system dependencies": "chromium-deps",
}
CACHE_PATH = {"poppler": "n/a", "chromium": "cold (cache miss)", "chromium-deps": "warm (cache hit)"}
DIRECT_HEADERS = {
    "Run sudo apt-get update && sudo apt-get install -y poppler-utils": "poppler",
    "Run npx playwright install --with-deps chromium": "chromium",
    "Run npx playwright install-deps chromium": "chromium-deps",
}
WRAPPER_HEADER = re.compile(r"^Run bash \.\./scripts/ci-browser-setup\.sh (poppler|chromium-deps|chromium)\s*$")
RECORD = re.compile(
    r"^ci_browser_setup mode=(\S+) attempt=(\d+) status=(\d+) duration_seconds=(\d+) dns_failure=(true|false)"
    # Added once the wrapper retried timeouts and transient failures; older records lack them.
    r"(?: timed_out=(true|false) transient_failure=(true|false))?\s*$"
)
TIMESTAMP = re.compile(r"^\ufeff?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?")

HEALTHY, RECOVERED, TERMINAL_DNS = "healthy_first_try", "recovered", "terminal_dns"
RECOVERED_TIMEOUT = "recovered_timeout_or_transient"
FAILED_OTHER, TIMEOUT_NO_DNS, CANCELLED = "failed_non_dns", "timeout_no_dns", "cancelled"
NO_FINAL, UNKNOWN = "no_final_record", "unknown"
OBSERVED = {HEALTHY, RECOVERED, RECOVERED_TIMEOUT, TERMINAL_DNS, FAILED_OTHER, TIMEOUT_NO_DNS}

README = """# CI setup metrics

Machine-readable dataset and report for the CI browser and Poppler setup steps.

- `invocations.jsonl`: one row per setup-step invocation, keyed by
  `run_id/run_attempt/job_id/step_number`. Rows are upserted, never deleted.
- `report.md`: the current report, regenerated from the whole dataset.

Source logs expire under the repository's Actions log retention. Rows already
collected stay here; anything that expired before collection is counted as
`unknown` in the coverage line. The report is a view; this branch's git history
is the durable record. See `docs/ci-setup-metrics.md` on the default branch.
"""


@dataclass
class Response:
    status: int
    body: bytes = b""
    headers: dict[str, str] = field(default_factory=dict)


Fetch = Callable[[str, "str | None"], Response]


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def rate_limit_delay(status: int, headers, now: float) -> float | None:
    """Seconds to wait when GitHub says the rate limit is spent, else None."""
    if status not in (403, 429):
        return None
    lowered = {str(k).lower(): v for k, v in dict(headers).items()}
    if lowered.get("retry-after", "").isdigit():
        return float(lowered["retry-after"]) + 1
    if lowered.get("x-ratelimit-remaining") == "0" and lowered.get("x-ratelimit-reset", "").isdigit():
        return max(float(lowered["x-ratelimit-reset"]) - now, 0) + 1
    return None


def default_fetch(url: str, token: str | None) -> Response:
    """GET without following redirects, so a token never reaches a log host."""
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "ci-setup-metrics"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
        headers["X-GitHub-Api-Version"] = "2022-11-28"
    opener = urllib.request.build_opener(_NoRedirect)
    failures = limited = 0
    while True:
        try:
            with opener.open(urllib.request.Request(url, headers=headers), timeout=60) as resp:
                return Response(resp.status, resp.read(), dict(resp.headers))
        except urllib.error.HTTPError as err:
            delay = rate_limit_delay(err.code, err.headers, time.time())
            if delay is not None and limited < 3:
                limited += 1
                print(f"rate limited; waiting {delay:.0f}s", file=sys.stderr)
                time.sleep(delay)
                continue
            if err.code < 500 or failures == 3:
                return Response(err.code, err.read() or b"", dict(err.headers))
        except (urllib.error.URLError, TimeoutError):
            if failures == 3:
                raise
        time.sleep(2 ** failures)
        failures += 1


class GitHubClient:
    def __init__(self, token: str | None, repo: str, fetch: Fetch = default_fetch):
        self.token, self.repo, self.fetch = token, repo, fetch
        self._prs_by_sha: dict[str, list[int]] = {}

    def prs_for_sha(self, sha: str) -> list[int]:
        """Pull requests GitHub links to a commit. The run payload often omits them."""
        if sha not in self._prs_by_sha:
            resp = self.fetch(f"{API}/repos/{self.repo}/commits/{sha}/pulls?per_page=100", self.token)
            self._prs_by_sha[sha] = sorted(p["number"] for p in json.loads(resp.body)) if resp.status == 200 else []
        return self._prs_by_sha[sha]

    def _json(self, url: str):
        resp = self.fetch(url, self.token)
        if resp.status != 200:
            raise RuntimeError(f"GitHub API returned {resp.status} for {url}")
        return json.loads(resp.body)

    def _pages(self, url: str, key: str):
        """Yield every item, paging until a short page; never trusts a total count."""
        joiner = "&" if "?" in url else "?"
        page = 1
        while True:
            data = self._json(f"{url}{joiner}per_page=100&page={page}")
            items = data[key]
            yield from items
            if len(items) < 100:
                return
            page += 1

    def runs(self, since: dt.date, until: dt.date):
        """Completed CI runs created in [since, until], in 7-day windows (search caps at 1000 results)."""
        start = since
        while start <= until:
            end = min(start + dt.timedelta(days=6), until)
            created = urllib.parse.quote(f"{start.isoformat()}..{end.isoformat()}", safe="")
            url = f"{API}/repos/{self.repo}/actions/workflows/{WORKFLOW}/runs?status=completed&created={created}"
            yield from self._pages(url, "workflow_runs")
            start = end + dt.timedelta(days=1)

    def jobs(self, run_id: int, attempt: int):
        return self._pages(f"{API}/repos/{self.repo}/actions/runs/{run_id}/attempts/{attempt}/jobs", "jobs")

    def job_log(self, job_id: int) -> str | None:
        """The job log, or None when it is missing, expired, or unreadable."""
        url = f"{API}/repos/{self.repo}/actions/jobs/{job_id}/logs"
        resp = self.fetch(url, self.token)
        if resp.status in (301, 302, 303, 307, 308) and resp.headers.get("Location"):
            resp = self.fetch(resp.headers["Location"], None)
        if resp.status != 200:
            print(f"warning: no log for job {job_id} (HTTP {resp.status})", file=sys.stderr)
            return None
        return resp.body.decode("utf-8", errors="replace")


def _time(value: str) -> dt.datetime:
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def _sections(log: str) -> dict[str, tuple[str, list[str]]]:
    """Map setup mode to (era, lines) using the step's own `Run ...` group header."""
    found: dict[str, tuple[str, list[str]]] = {}
    current: list[str] | None = None
    for raw in log.splitlines():
        line = TIMESTAMP.sub("", raw)
        if line.startswith("##[group]"):
            current = None
            header = line[len("##[group]"):].rstrip()
            wrapper = WRAPPER_HEADER.match(header)
            if wrapper:
                current = found.setdefault(wrapper.group(1), ("wrapper", []))[1]
            elif header in DIRECT_HEADERS:
                current = found.setdefault(DIRECT_HEADERS[header], ("direct", []))[1]
            continue
        if current is not None:
            current.append(line)
    return found


def invocation_key(run_id, run_attempt, job_id, step_number) -> str:
    return f"{run_id}/{run_attempt}/{job_id}/{step_number}"


def parse_job(run: dict, job: dict, log: str | None) -> list[dict]:
    """One invocation per setup step that ran. Skipped steps are not invocations."""
    sections = _sections(log) if log is not None else {}
    prs = run.get("pull_requests") or []
    out = []
    for step in job.get("steps", []):
        mode = STEP_MODES.get(step.get("name"))
        if mode is None or step.get("conclusion") in (None, "skipped"):
            continue
        era, lines = sections.get(mode, ("unknown", []))
        records = []
        for line in lines:
            match = RECORD.match(line)
            if match:
                records.append({
                    "attempt": int(match.group(2)),
                    "status": int(match.group(3)),
                    "duration_seconds": int(match.group(4)),
                    "dns_failure": match.group(5) == "true",
                    "timed_out": match.group(6) == "true",
                    "transient_failure": match.group(7) == "true",
                })
        started, completed = step.get("started_at"), step.get("completed_at")
        elapsed = int((_time(completed) - _time(started)).total_seconds()) if started and completed else None
        out.append({
            "key": invocation_key(run["id"], job["run_attempt"], job["id"], step["number"]),
            "run_id": run["id"], "run_attempt": job["run_attempt"], "job_id": job["id"],
            "job_name": job["name"], "step_number": step["number"], "step_name": step["name"],
            "mode": mode, "cache_path": CACHE_PATH[mode], "era": era,
            "conclusion": step["conclusion"], "started_at": started, "completed_at": completed,
            "elapsed_seconds": elapsed, "records": records,
            "dns_text": any(DNS_RE.search(line) for line in lines),
            "permanent_text": any(PERMANENT_RE.search(line) for line in lines),
            "logs_available": log is not None and mode in sections,
            "head_sha": run.get("head_sha"), "event": run.get("event"),
            "pr": prs[0]["number"] if prs else None,
            "run_url": run.get("html_url"), "job_url": job.get("html_url"),
        })
    return out


def classify(inv: dict) -> str:
    if inv["conclusion"] == "cancelled":
        return CANCELLED
    # Missing or expired logs leave era "unknown", which is never counted as an outcome.
    records, ok = inv["records"], inv["conclusion"] == "success"
    if inv["era"] == "direct":
        if ok:
            return HEALTHY
        if inv["permanent_text"] or not inv["dns_text"]:
            return FAILED_OTHER
        return TERMINAL_DNS
    if inv["era"] != "wrapper":
        return UNKNOWN
    if not records:
        return NO_FINAL if not ok else UNKNOWN
    last = records[-1]
    # Rows saved before these fields existed load without them.
    last_timed_out = last.get("timed_out", False) or last["status"] == TIMEOUT_STATUS
    if last["status"] in CANCEL_STATUSES and not last.get("timed_out", False):
        return CANCELLED
    if ok:
        if last["status"] != 0:
            return UNKNOWN
        if len(records) == 1:
            return HEALTHY
        first = records[0]
        # DNS keeps its own kind so the DNS recovery rate keeps its denominator.
        if first["dns_failure"]:
            return RECOVERED
        if first.get("timed_out", False) or first.get("transient_failure", False):
            return RECOVERED_TIMEOUT
        return UNKNOWN
    if last["status"] == 0:
        return UNKNOWN
    if inv["permanent_text"] or not last["dns_failure"]:
        return TIMEOUT_NO_DNS if last_timed_out and not inv["dns_text"] else FAILED_OTHER
    return TERMINAL_DNS


def initial_dns_failure(inv: dict, kind: str) -> bool:
    if inv["era"] == "wrapper":
        return bool(inv["records"]) and inv["records"][0]["dns_failure"] and not inv["permanent_text"]
    return kind == TERMINAL_DNS


def collect_iter(client: GitHubClient, since: dt.date, until: dt.date, skip=frozenset()):
    """Yield the invocations of each run attempt not in `skip`, one attempt at a time."""
    for run in client.runs(since, until):
        for attempt in range(1, run.get("run_attempt", 1) + 1):
            if (run["id"], attempt) in skip:
                continue
            found = []
            for job in client.jobs(run["id"], attempt):
                job.setdefault("run_attempt", attempt)
                names = {step.get("name") for step in job.get("steps", []) if step.get("conclusion") not in (None, "skipped")}
                if names & set(STEP_MODES):
                    found += parse_job(run, job, client.job_log(job["id"]))
            for row in found:
                # Only DNS failures feed the episode table, so only they need the extra lookup.
                if row["pr"] is None and row["head_sha"] and initial_dns_failure(row, classify(row)):
                    linked = client.prs_for_sha(row["head_sha"])
                    row["pr"] = linked[0] if linked else None
            yield found


def collect(client: GitHubClient, since: dt.date, until: dt.date, skip=frozenset()) -> list[dict]:
    return [row for found in collect_iter(client, since, until, skip) for row in found]


def complete_attempts(rows: list[dict]) -> set[tuple[int, int]]:
    """Run attempts whose rows all have readable logs. A finished attempt never changes, so skip it."""
    seen: dict[tuple[int, int], bool] = {}
    for row in rows:
        key = (row["run_id"], row["run_attempt"])
        seen[key] = seen.get(key, True) and row["logs_available"]
    return {key for key, readable in seen.items() if readable}


def merge(existing: list[dict], new: list[dict]) -> list[dict]:
    """Upsert by key. A row with a readable log is never replaced by one without."""
    rows = {row["key"]: row for row in existing}
    for row in new:
        old = rows.get(row["key"])
        if old and old["logs_available"] and not row["logs_available"]:
            continue
        rows[row["key"]] = row
    return sorted(rows.values(), key=lambda r: (r["started_at"] or "", r["key"]))


def load(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def save(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(row, sort_keys=True) + "\n" for row in rows))


def _p95(values: list[int]) -> int:
    return sorted(values)[math.ceil(0.95 * len(values)) - 1]


def _rate(part: int, whole: int) -> str:
    return f"{part}/{whole} ({100 * part / whole:.1f}%)" if whole else "n/a (no observations)"


def summarize(rows: list[dict]) -> dict:
    kinds = [(row, classify(row)) for row in rows]
    counts = {kind: sum(1 for _, k in kinds if k == kind) for kind in
              (HEALTHY, RECOVERED, RECOVERED_TIMEOUT, TERMINAL_DNS, FAILED_OTHER, TIMEOUT_NO_DNS, CANCELLED,
               NO_FINAL, UNKNOWN)}
    observed = sum(counts[k] for k in OBSERVED)
    initial = [row for row, kind in kinds if initial_dns_failure(row, kind)]
    wrapper_initial = [row for row in initial if row["era"] == "wrapper"]
    elapsed = [row["elapsed_seconds"] for row, kind in kinds
               if row["conclusion"] == "success" and row["elapsed_seconds"] is not None and kind in OBSERVED]
    return {
        "total": len(rows), "counts": counts, "observed": observed,
        "terminal_dns": counts[TERMINAL_DNS], "recovered": counts[RECOVERED],
        "initial_dns_wrapper": len(wrapper_initial),
        "elapsed_n": len(elapsed),
        "elapsed_median": statistics.median(elapsed) if elapsed else None,
        "elapsed_p95": _p95(elapsed) if len(elapsed) >= MIN_P95_SAMPLES else None,
        "timeouts": counts[TIMEOUT_NO_DNS],
        "recovered_timeout": counts[RECOVERED_TIMEOUT],
        "coverage": _rate(observed, len(rows)),
    }


def episodes(rows: list[dict]) -> list[list[dict]]:
    """Group initial-DNS-failure invocations that start within an hour of each other."""
    events = sorted((r for r in rows if initial_dns_failure(r, classify(r)) and r["started_at"]),
                    key=lambda r: r["started_at"])
    groups: list[list[dict]] = []
    for row in events:
        if groups and _time(row["started_at"]) - _time(groups[-1][-1]["started_at"]) <= EPISODE_GAP:
            groups[-1].append(row)
        else:
            groups.append([row])
    return groups


def _summary_table(title: str, rows: list[dict]) -> list[str]:
    s = summarize(rows)
    p95 = f"{s['elapsed_p95']} s" if s["elapsed_p95"] is not None else f"insufficient samples (n={s['elapsed_n']}, need {MIN_P95_SAMPLES})"
    median = f"{s['elapsed_median']:g} s (n={s['elapsed_n']})" if s["elapsed_median"] is not None else "n/a (no successful samples)"
    recovery = _rate(s["recovered"], s["initial_dns_wrapper"]) if any(r["era"] == "wrapper" for r in rows) else "n/a (no retry in this era)"
    c = s["counts"]
    return [
        f"### {title}", "",
        "| Metric | Value |", "| --- | --- |",
        f"| Terminal DNS failures / observed invocations | {_rate(s['terminal_dns'], s['observed'])} |",
        f"| Recovered / invocations with an initial DNS failure | {recovery} |",
        f"| Elapsed seconds, successful steps (includes retry wait): median | {median} |",
        f"| Elapsed seconds: p95 | {p95} |",
        f"| Recovered after a timed-out or transient-network attempt | {s['recovered_timeout']} |",
        f"| Non-DNS timeouts (attempt deadline hit, no DNS evidence, not recovered): rollout guardrail | {s['timeouts']} |",
        f"| Collection coverage (observed / all invocations) | {s['coverage']} |",
        f"| Not classified: cancelled / no final record / unknown | {c[CANCELLED]} / {c[NO_FINAL]} / {c[UNKNOWN]} |",
        "",
    ]


def render_report(rows: list[dict]) -> str:
    if not rows:
        return "# CI setup metrics\n\nNo setup invocations collected yet.\n"
    started = [r["started_at"] for r in rows if r["started_at"]]
    lines = [
        "# CI setup metrics", "",
        f"Data through {max(started)} (earliest {min(started)}). "
        f"{len(rows)} setup-step invocations from the `{WORKFLOW}` workflow.",
        "",
        "This is observational evidence, not a savings estimate. Rates carry their counts; "
        "small samples are not extrapolated. Adoption, keep and revert decisions stay with a human reviewer.",
        "",
        "## Definitions", "",
        "- **Invocation**: one setup step that ran (skipped steps are not counted), keyed by run, run attempt, job and step. "
        "Earlier attempts of a re-run are separate invocations.",
        "- **Era** comes from the step's own log header: `wrapper` runs `scripts/ci-browser-setup.sh` (emits attempt records); "
        "`direct` is the original single command. It is not inferred from dates or branch names.",
        "- **Terminal DNS failure**: the step failed with DNS evidence in its output and no permanent-error text. "
        "`direct` rows are classified from the step output alone, using the wrapper's same DNS pattern; "
        "the baseline has no structured records, so recovery is not defined for it.",
        "- **Recovered**: first attempt had a DNS failure and a later attempt succeeded. "
        "A first attempt that hit the attempt deadline or a transient connection failure, then recovered, "
        "is counted on its own row so the DNS recovery rate keeps its denominator.",
        "- **Elapsed** is the step's start-to-finish time from the Actions API, so it includes the 15 s retry wait "
        "(the wrapper's per-attempt `duration_seconds` does not).",
        "- **Not classified** (cancelled, no final record, unknown) is shown separately and excluded from rates. "
        "A missing or expired log is `unknown`, never a success or zero failures.",
        "", "## Before and after adoption", "",
        "`direct` is the pre-adoption baseline and `wrapper` is the candidate. "
        "Each era lists the workflow events its rows came from: wrapper rows that only come from "
        "`pull_request` runs observe an unmerged change, not adopted behavior.",
        "",
    ]
    lines += _summary_table("All invocations", rows)
    for era, label in (("direct", "Before: direct install (baseline)"), ("wrapper", "After: bounded retry wrapper")):
        subset = [r for r in rows if r["era"] == era]
        if subset:
            lines += _summary_table(f"{label}, n={len(subset)}", subset)
            first = min(subset, key=lambda r: r["started_at"] or "")
            events = {}
            for row in subset:
                events[row["event"]] = events.get(row["event"], 0) + 1
            listing = ", ".join(f"{name}={count}" for name, count in sorted(events.items(), key=lambda p: str(p[0])))
            lines += [f"First observed: {first['started_at']} ([run]({first['run_url']})). Events: {listing}.", ""]
        else:
            lines += [f"### {label}", "", "No invocations observed.", ""]
    lines += ["## By mode and cache path", "",
              "| Era | Mode | Cache path | Invocations | Terminal DNS | Recovered | Median s | n |",
              "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |"]
    for era in ("direct", "wrapper"):
        for mode in STEP_MODES.values():
            subset = [r for r in rows if r["era"] == era and r["mode"] == mode]
            if subset:
                s = summarize(subset)
                median = f"{s['elapsed_median']:g}" if s["elapsed_median"] is not None else "n/a"
                lines.append(f"| {era} | {mode} | {CACHE_PATH[mode]} | {s['total']} | {s['terminal_dns']} | "
                             f"{s['recovered']} | {median} | {s['elapsed_n']} |")
    lines += ["", "## Outage episodes", "",
              f"Initial DNS failures starting within {int(EPISODE_GAP.total_seconds() // 60)} minutes of each other "
              "are one episode: they share a cause and are not independent incidents.", ""]
    groups = episodes(rows)
    if groups:
        lines += ["| First failure | Last failure | Invocations | Workflow runs | Pull requests (as linked by GitHub) | Recovered | Terminal |",
                  "| --- | --- | ---: | ---: | ---: | ---: | ---: |"]
        for group in groups:
            kinds = [classify(r) for r in group]
            prs = {r["pr"] for r in group if r["pr"] is not None}
            lines.append(f"| {group[0]['started_at']} | {group[-1]['started_at']} | {len(group)} | "
                         f"{len({r['run_id'] for r in group})} | {len(prs)} | "
                         f"{kinds.count(RECOVERED)} | {kinds.count(TERMINAL_DNS)} |")
    else:
        lines.append("None observed.")
    listed = [(r, classify(r)) for r in rows if classify(r) != HEALTHY]
    listed.sort(key=lambda pair: pair[0]["started_at"] or "", reverse=True)
    lines += ["", "## Non-healthy invocations", "",
              f"Most recent {min(len(listed), LISTED_LIMIT)} of {len(listed)}. Every row links to its source run and job.", ""]
    if listed:
        lines += ["| Started | Outcome | Era | Mode | Event | Attempt | Source |", "| --- | --- | --- | --- | --- | ---: | --- |"]
        for row, kind in listed[:LISTED_LIMIT]:
            lines.append(f"| {row['started_at']} | {kind} | {row['era']} | {row['mode']} | {row['event']} | "
                         f"{row['run_attempt']} | [job]({row['job_url']}) |")
    else:
        lines.append("None.")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    today = dt.datetime.now(dt.timezone.utc).date()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "Rhionin/stockbot"))
    parser.add_argument("--since", type=dt.date.fromisoformat, default=today - dt.timedelta(days=14))
    parser.add_argument("--until", type=dt.date.fromisoformat, default=today)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--summary", action="store_true", help="append the report to $GITHUB_STEP_SUMMARY")
    args = parser.parse_args(argv)

    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    if not token:
        print("GH_TOKEN or GITHUB_TOKEN is required", file=sys.stderr)
        return 2
    args.data_dir.mkdir(parents=True, exist_ok=True)
    dataset = args.data_dir / "invocations.jsonl"
    rows = load(dataset)
    client = GitHubClient(token, args.repo)

    def publish() -> None:
        save(dataset, rows)
        (args.data_dir / "README.md").write_text(README)
        report = render_report(rows)
        (args.report or args.data_dir / "report.md").write_text(report)
        if args.summary and os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
                out.write(report)

    try:
        for count, found in enumerate(collect_iter(client, args.since, args.until, complete_attempts(rows)), 1):
            rows = merge(rows, found)
            if count % SAVE_EVERY == 0:
                save(dataset, rows)  # a cut-off run keeps what it collected
    finally:
        # On any failure the dataset and report still agree on what was collected.
        publish()
    print(f"{len(rows)} invocations in dataset")
    return 0


if __name__ == "__main__":
    sys.exit(main())
