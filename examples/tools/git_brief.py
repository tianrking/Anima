#!/usr/bin/env python3
import json
import os
import subprocess
import sys

args = json.load(sys.stdin)
repo = args.get("repo_path") or os.getcwd()
commits = max(1, min(int(args.get("commits", 5)), 20))


def run(cmd):
    p = subprocess.run(cmd, cwd=repo, capture_output=True, text=True)
    return p.stdout.strip() if p.returncode == 0 else f"(error: {p.stderr.strip()})"


result = {
    "repo": os.path.abspath(repo),
    "branch": run(["git", "rev-parse", "--abbrev-ref", "HEAD"]),
    "status": run(["git", "status", "--short"]),
    "recent_commits": run(["git", "log", f"-n{commits}", "--oneline"]).splitlines(),
    "diff_stat": run(["git", "diff", "--stat"]),
}
print(json.dumps(result, ensure_ascii=False, indent=2))
