"""Find successful checks and unexpired packages from trusted main pushes."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time

env = os.environ
platforms = {"windows": "windows-2025", "linux": "ubuntu-24.04", "macos": "macos-15-intel"}
suites = ["ui_smoke", "ui_ai", "ui_connections", "ui_recent", "ui_navigation", "ui_people"]
desktop_tests = {"tests/desktop.test.cjs", "tests/desktop-smoke.cjs"}
ui_paths = {f"tests/{suite}.py" for suite in suites}
tree = subprocess.check_output(["git", "ls-tree", "-rz", "HEAD"]).split(b"\0")
lock = hashlib.sha256(Path("package-lock.json").read_bytes()).hexdigest()


def key(lane):
    # Unknown files are inputs to every lane. Ignore only known independent tests.
    ignore = ui_paths - {f"tests/{lane}.py"}
    if lane not in platforms:
        ignore = ignore | desktop_tests
    digest = hashlib.sha256()
    for entry in tree:
        if not entry:
            continue
        path = os.fsdecode(entry.split(b"\t", 1)[1])
        if path in ignore or (lane not in platforms and path.startswith("desktop/")):
            continue
        if lane != "android" and path.startswith(("app/src/main/java/", "app/src/test/")):
            continue
        digest.update(entry + b"\0")
    if lane in platforms:
        digest.update(lock.encode())
    if lane == "android":
        digest.update(env["SIGNER"].encode())
    return digest.hexdigest()


def api(path):
    data = subprocess.check_output(["gh", "api", f"repos/{env['GITHUB_REPOSITORY']}/actions/{path}"], timeout=25)
    return json.loads(data)


keys = {lane: key(lane) for lane in ["android", *platforms, *suites]}
prefix = {"android": "mwTasky-release", **{p: "mwTasky-desktop-" + p for p in platforms}}
names = {p: f"{label}-{keys[p]}" for p, label in prefix.items()}
sources = {}
passed = set()
decided_suites = set()
if env["GITHUB_EVENT_NAME"] == "push" and env["GITHUB_REF"] == "refs/heads/main":
    try:
        runs = api("workflows/build.yml/runs?branch=main&event=push&per_page=30")["workflow_runs"]
        for run in runs:
            rid = run["id"]
            if (rid >= int(env["GITHUB_RUN_ID"]) or run["head_repository"]["full_name"] != env["GITHUB_REPOSITORY"]
                    or run["path"] != ".github/workflows/build.yml" or run["head_branch"] != "main"):
                continue
            # A different version cannot match. Avoid scanning older releases.
            old = subprocess.run(["git", "show", run["head_sha"] + ":package.json"], capture_output=True)
            if old.returncode or json.loads(old.stdout)["version"] != json.loads(Path("package.json").read_text())["version"]:
                continue
            jobs = api(f"runs/{rid}/jobs?per_page=100")["jobs"]
            successful = {job["name"] for job in jobs if job["conclusion"] == "success"}
            for job in jobs:
                if job["name"] == "mobile-ui":
                    steps = {step["name"]: step["conclusion"] for step in job.get("steps", [])}
                    for suite in suites:
                        result = steps.get(f"{suite} {keys[suite]}")
                        if suite not in decided_suites and result in {"success", "failure", "cancelled", "timed_out"}:
                            decided_suites.add(suite)
                            if result == "success":
                                passed.add(suite)
            artifacts = api(f"runs/{rid}/artifacts?per_page=100")["artifacts"]
            available = {a["name"] for a in artifacts if not a["expired"] and a["size_in_bytes"] > 0
                         and time.strptime(a["expires_at"], "%Y-%m-%dT%H:%M:%SZ") > time.gmtime(time.time()+7200)}
            for lane, name in names.items():
                job = "build" if lane == "android" else f"desktop-{lane}"
                if job in successful and name in available:
                    sources.setdefault(lane, str(rid))
            if len(sources) == len(names) and len(passed) == len(suites):
                break
    except (subprocess.SubprocessError, KeyError, ValueError, TypeError) as error:
        print(f"::warning::History lookup incomplete ({type(error).__name__}). Unconfirmed work will run.")

matrix = [{"platform": p, "os": runner} for p, runner in platforms.items() if p not in sources]
plan = {"keys": keys, "names": names, "sources": sources, "passed": sorted(passed),
        "ui": len(passed) < len(suites), "desktop": bool(matrix), "matrix": {"include": matrix}}
with open(env["GITHUB_OUTPUT"], "a") as out:
    print("plan="+json.dumps(plan, separators=(",", ":")), file=out)
with open(env["GITHUB_STEP_SUMMARY"], "a") as out:
    print("### Повторное использование результатов", file=out)
    for lane in [*suites, *names]:
        state = "проверка уже прошла" if lane in passed else f"пакет из запуска {sources[lane]}" if lane in sources else "выполнить"
        print(f"- {lane} — {state}", file=out)
