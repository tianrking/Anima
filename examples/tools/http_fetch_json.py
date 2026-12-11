#!/usr/bin/env python3
import json
import sys
import urllib.request

args = json.load(sys.stdin)
url = args["url"].strip()
if not (url.startswith("http://") or url.startswith("https://")):
    print(json.dumps({"error": "Only http:// and https:// URLs are supported"}))
    sys.exit(1)

timeout = max(1.0, min(float(args.get("timeout_secs", 8.0)), 30.0))
req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "Anima-Forge/0.2"})
with urllib.request.urlopen(req, timeout=timeout) as resp:
    raw = resp.read(262144).decode("utf-8", errors="replace")
    try:
        parsed = json.loads(raw)
        print(json.dumps({"status": resp.status, "body": parsed}, ensure_ascii=False, indent=2))
    except Exception:
        print(json.dumps({"status": resp.status, "text": raw[:8192]}, ensure_ascii=False, indent=2))
