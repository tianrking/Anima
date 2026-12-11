#!/usr/bin/env python3
import json
import os
import sqlite3
import sys

args = json.load(sys.stdin)
db_path = os.path.abspath(args["db_path"])
mode = args.get("mode", "tables")
limit = max(1, min(int(args.get("limit", 50)), 200))

if not os.path.isfile(db_path):
    print(json.dumps({"error": f"Database file not found: {db_path}"}))
    sys.exit(1)

conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
conn.row_factory = sqlite3.Row
cur = conn.cursor()

try:
    if mode == "tables":
        rows = cur.execute(
            "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') ORDER BY name"
        ).fetchall()
        print(json.dumps([dict(r) for r in rows], indent=2))
    elif mode == "schema":
        rows = cur.execute(
            "SELECT name, type, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name"
        ).fetchall()
        print(json.dumps([dict(r) for r in rows], indent=2))
    elif mode == "query":
        sql = (args.get("sql") or "").strip()
        prefix = sql.split(None, 1)[0].upper() if sql else ""
        if prefix not in {"SELECT", "PRAGMA", "EXPLAIN", "WITH"}:
            print(json.dumps({"error": "Only read-only SELECT/PRAGMA/EXPLAIN/WITH queries are allowed"}))
            sys.exit(1)
        rows = cur.execute(sql).fetchmany(limit)
        print(json.dumps([dict(r) for r in rows], indent=2, default=str))
    else:
        print(json.dumps({"error": f"Unsupported mode: {mode}"}))
        sys.exit(1)
finally:
    conn.close()
