#!/usr/bin/env python3
import json
import socket
import sys

args = json.load(sys.stdin)
host = args.get("host") or "127.0.0.1"
port = int(args["port"])

sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
sock.settimeout(2.0)
try:
    err = sock.connect_ex((host, port))
    print(json.dumps({"host": host, "port": port, "open": err == 0}))
finally:
    sock.close()
