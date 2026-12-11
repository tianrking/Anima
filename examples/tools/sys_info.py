#!/usr/bin/env python3
import json
import os
import platform
import shutil
import sys

args = json.load(sys.stdin)
target = args.get("path") or os.getcwd()
disk = shutil.disk_usage(target)
load = os.getloadavg() if hasattr(os, "getloadavg") else (0.0, 0.0, 0.0)

print(json.dumps({
    "os": platform.system(),
    "release": platform.release(),
    "machine": platform.machine(),
    "python": platform.python_version(),
    "cpu_count": os.cpu_count(),
    "load_avg": {"1m": round(load[0], 2), "5m": round(load[1], 2), "15m": round(load[2], 2)},
    "disk_gb": {
        "total": round(disk.total / (1024**3), 2),
        "used": round(disk.used / (1024**3), 2),
        "free": round(disk.free / (1024**3), 2),
    },
}, indent=2))
