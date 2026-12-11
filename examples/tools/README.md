# Starter Forge Pack

Drop any pair of `<tool>.toml` + `<tool>.py` from this directory into `~/.anima/tools/` (and `chmod +x ~/.anima/tools/*.py`) to hot-load them immediately into a running `anima` daemon—no restart required:

```bash
cp examples/tools/*.toml examples/tools/*.py ~/.anima/tools/
chmod +x ~/.anima/tools/*.py
```

| Tool | Description |
| --- | --- |
| `git_brief` | Current branch, short status, recent commits, and diffstat |
| `sqlite_query` | Read-only SQLite inspector (`tables`, `schema`, or `SELECT`/`PRAGMA` query) |
| `http_fetch_json` | Bounded JSON HTTP GET helper |
| `port_check` | Fast TCP port reachability check |
| `sys_info` | OS, CPU, load average, and disk usage summary |
