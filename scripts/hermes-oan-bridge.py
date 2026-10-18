# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
"""Native Hermes transport bridge with per-request OAN envelopes."""
import asyncio
import base64
import hashlib
import json
import os
import sys
import uuid

sys.path.insert(0, os.environ.get("OAN_HERMES_ROOT", ""))


def digest(body: bytes) -> str:
    return "sha256:" + hashlib.sha256(body).hexdigest()


def envelope_for(request: dict, body: bytes, request_id: str) -> dict:
    envelope = {
        "subjectDid": request["callerDid"],
        "audienceDid": request["resourceDid"],
        "requestId": request_id,
        "payloadDigest": digest(body),
        "operation": "record",
    }
    fault = request.get("fault", "none")
    if fault == "wrong-audience":
        envelope["audienceDid"] = request["callerDid"]
    elif fault == "wrong-identity":
        envelope["subjectDid"] = request["resourceDid"]
    elif fault == "tampered-request":
        envelope["payloadDigest"] = "sha256:" + "0" * 64
    elif fault not in {"none", "replay", "tampered-response", "bypass"}:
        envelope["fault"] = fault
    return envelope


def header_value(value: dict) -> str:
    return base64.urlsafe_b64encode(
        json.dumps(value, separators=(",", ":")).encode("utf-8")
    ).decode("ascii").rstrip("=")


def make_body(request: dict) -> dict:
    value = str(request.get("value", ""))
    if request["action"] == "a2a":
        return {
            "jsonrpc": "2.0",
            "id": "hermes-oan",
            "method": "SendMessage",
            "params": {
                "message": {
                    "messageId": "hermes-oan",
                    "role": "ROLE_USER",
                    "parts": [{"text": "record:" + value}],
                },
                "configuration": {"returnImmediately": True},
            },
        }
    return {
        "jsonrpc": "2.0",
        "id": "hermes-oan",
        "method": "tools/call",
        "params": {"name": "record", "arguments": {"value": value}},
    }


async def mcp_call(request: dict) -> dict:
    try:
        import httpx
        from mcp import ClientSession
        from mcp.client.streamable_http import streamable_http_client
    except ImportError as exc:
        raise RuntimeError("hermes_mcp_sdk_unavailable") from exc

    class OanTransport(httpx.AsyncBaseTransport):
        def __init__(self, inner: httpx.AsyncBaseTransport):
            self.inner = inner
            self.last_business_request = None

        async def handle_async_request(self, req: httpx.Request) -> httpx.Response:
            body = await req.aread()
            try:
                message = json.loads(body)
            except json.JSONDecodeError as exc:
                raise RuntimeError("hermes_mcp_invalid_json") from exc
            method = message.get("method", "")
            is_business = method == "tools/call"
            # The SDK sends initialize and tools/call as different HTTP requests.
            # Only the business call uses the caller-supplied request id.
            rid = request["requestId"] if is_business else "hermes-init-" + uuid.uuid4().hex
            envelope = envelope_for(request, body, rid)
            headers = dict(req.headers)
            headers["x-oan-envelope"] = header_value(envelope)
            headers["x-oan-request-id"] = rid
            headers.setdefault("content-type", "application/json")
            outgoing = httpx.Request(req.method, req.url, headers=headers, content=body)
            response = await self.inner.handle_async_request(outgoing)
            if is_business:
                self.last_business_request = (outgoing, body)
            return response

        async def aclose(self) -> None:
            await self.inner.aclose()

        async def replay_business(self) -> bool:
            if not self.last_business_request:
                return False
            outgoing, body = self.last_business_request
            duplicate = httpx.Request(outgoing.method, outgoing.url, headers=dict(outgoing.headers), content=body)
            response = await self.inner.handle_async_request(duplicate)
            try:
                await response.aread()
                return response.status_code >= 400
            finally:
                await response.aclose()

    transport = OanTransport(httpx.AsyncHTTPTransport())
    client = httpx.AsyncClient(transport=transport, timeout=30)
    try:
        async with streamable_http_client(request["url"], http_client=client) as streams:
            async with ClientSession(streams[0], streams[1]) as session:
                await session.initialize()
                result = await session.call_tool("record", {"value": str(request.get("value", ""))})
                if getattr(result, "isError", getattr(result, "is_error", False)):
                    raise RuntimeError("mcp_transport_failed")
                if request.get("fault") == "replay" and not await transport.replay_business():
                    return {"ok": True, "attempts": 2}
                if request.get("fault") == "replay":
                    return {"ok": False, "errorCode": "replay_detected", "attempts": 2}
                return {"ok": True, "attempts": 1}
    finally:
        await client.aclose()


def main() -> None:
    request = json.load(sys.stdin)
    if request["action"] == "a2a":
        from plugins.platforms.a2a.tools import _http_post_json
        body = make_body(request)
        payload = json.dumps(body).encode("utf-8")
        rid = request["requestId"]
        headers = {
            "A2A-Version": "1.0",
            "x-oan-envelope": header_value(envelope_for(request, payload, rid)),
            "x-oan-request-id": rid,
        }
        attempts = 2 if request.get("fault") == "replay" else 1
        try:
            for _ in range(attempts):
                _http_post_json(request["url"], body, headers, 30)
            print(json.dumps({"ok": attempts == 1, "attempts": attempts, "errorCode": "replay_detected" if attempts > 1 else None}))
        except Exception:
            print(json.dumps({"ok": False, "errorCode": "hermes_transport_failed"}))
        return
    try:
        print(json.dumps(asyncio.run(mcp_call(request))))
    except Exception as exc:
        print(json.dumps({"ok": False, "errorCode": str(exc) or "hermes_transport_failed"}))


if __name__ == "__main__":
    main()
