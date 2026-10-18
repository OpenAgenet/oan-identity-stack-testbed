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
if request["action"] == "a2a":
    body = {"jsonrpc": "2.0", "id": "hermes-oan", "method": "SendMessage", "params": {"message": {"messageId": "hermes-oan", "role": "ROLE_USER", "parts": [{"text": "record:" + value}]}, "configuration": {"returnImmediately": True}}}
else:
    body = {"jsonrpc": "2.0", "id": "hermes-oan", "method": "tools/call", "params": {"name": "record", "arguments": {"value": value}}}

# Hermes' A2A helper serializes with json.dumps(body). The MCP path below uses
# the same bytes explicitly via requests.data, so the digest is over the bytes
# that are actually put on the wire.
payload = json.dumps(body).encode("utf-8")
envelope = {"subjectDid": request["callerDid"], "audienceDid": request["resourceDid"], "requestId": request["requestId"], "payloadDigest": "sha256:" + hashlib.sha256(payload).hexdigest(), "operation": "record"}
if fault == "wrong-audience":
    envelope["audienceDid"] = request["callerDid"]
elif fault == "wrong-identity":
    envelope["subjectDid"] = request["resourceDid"]
elif fault in {"expired", "invalid-evidence", "unknown-status", "controller-substitution", "wrong-purpose", "missing-confirmation", "reflection", "unauthorized-operation", "forged-principal"}:
    envelope["fault"] = fault
elif fault == "tampered-request":
    envelope["payloadDigest"] = "sha256:" + "0" * 64
headers = {"x-oan-envelope": base64.urlsafe_b64encode(json.dumps(envelope, separators=(",", ":")).encode("utf-8")).decode("ascii").rstrip("="), "x-oan-request-id": request["requestId"]}

if request["action"] == "a2a":
    from plugins.platforms.a2a.tools import _http_post_json
    try:
        attempts = 2 if fault == "replay" else 1
        for _ in range(attempts):
            _http_post_json(url, body, {"A2A-Version": "1.0", **headers}, 30)
        print(json.dumps({"ok": True, "attempts": attempts}))
    except Exception:
        print(json.dumps({"ok": False, "errorCode": "hermes_transport_failed"}))
else:
    import requests
    try:
        attempts = 2 if fault == "replay" else 1
        response = None
        for _ in range(attempts):
            response = requests.post(url, data=payload, headers={"Content-Type": "application/json", "Accept": "application/json, text/event-stream", **headers}, timeout=30)
        assert response is not None
        if response.status_code >= 400:
            raise RuntimeError("mcp_transport_failed")
        print(json.dumps({"ok": True, "attempts": attempts}))
    except Exception:
        print(json.dumps({"ok": False, "errorCode": "hermes_transport_failed"}))


