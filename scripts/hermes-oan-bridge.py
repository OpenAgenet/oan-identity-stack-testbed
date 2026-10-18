# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
"""Deterministic native Hermes outbound bridge for OAN integration tests.

The process uses Hermes' own A2A client tool or MCP transport implementation;
it does not invoke a model. OAN envelope headers are produced by the lab
boundary and are verified by the protected ingress.
"""
import json
import base64
import hashlib
import os
import sys
sys.path.insert(0, os.environ.get("OAN_HERMES_ROOT", ""))

request = json.load(sys.stdin)
url = request["url"]
value = str(request.get("value", ""))
fault = request.get("fault", "none")
if fault != "none":
    print(json.dumps({"ok": False, "errorCode": "hermes_fault_injected"}))
    raise SystemExit(0)

if request["action"] == "a2a":
    body = {"jsonrpc": "2.0", "id": "hermes-oan", "method": "SendMessage", "params": {"message": {"messageId": "hermes-oan", "role": "ROLE_USER", "parts": [{"text": "record:" + value}]}, "configuration": {"returnImmediately": True}}}
else:
    body = {"jsonrpc": "2.0", "id": "hermes-oan", "method": "tools/call", "params": {"name": "record", "arguments": {"value": value}}}

payload = json.dumps(body, separators=(",", ":")).encode("utf-8")
envelope = {"subjectDid": request["callerDid"], "audienceDid": request["resourceDid"], "requestId": request["requestId"], "payloadDigest": "sha256:" + hashlib.sha256(payload).hexdigest(), "operation": "record"}
headers = {"x-oan-envelope": base64.urlsafe_b64encode(json.dumps(envelope, separators=(",", ":")).encode("utf-8")).decode("ascii").rstrip("="), "x-oan-request-id": request["requestId"]}

if request["action"] == "a2a":
    from plugins.platforms.a2a.tools import _http_post_json
    try:
        _http_post_json(url, body, {"A2A-Version": "1.0", **headers}, 30)
        print(json.dumps({"ok": True}))
    except Exception:
        print(json.dumps({"ok": False, "errorCode": "hermes_transport_failed"}))
else:
    import requests
    try:
        response = requests.post(url, json=body, headers={"Content-Type": "application/json", "Accept": "application/json, text/event-stream", **headers}, timeout=30)
        if response.status_code >= 400:
            raise RuntimeError("mcp_transport_failed")
        print(json.dumps({"ok": True}))
    except Exception:
        print(json.dumps({"ok": False, "errorCode": "hermes_transport_failed"}))
