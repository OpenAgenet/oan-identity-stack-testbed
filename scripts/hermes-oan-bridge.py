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
import urllib.error
import urllib.request


def b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def split_response_proof(body: bytes, header_token: str | None) -> tuple[bytes, str | None]:
    marker = b"\nevent: oan-response-proof\ndata: "
    offset = body.rfind(marker)
    if offset < 0:
        return body, header_token
    proof_line = body[offset + len(marker):].splitlines()[0]
    try:
        stream_token = proof_line.decode("ascii")
    except UnicodeDecodeError as exc:
        raise RuntimeError("response_envelope_invalid") from exc
    return body[:offset], header_token or stream_token


def verify_response(request: dict, transport, response_body: bytes, status: int) -> None:
    token = transport.last_response_envelope
    if not token:
        raise RuntimeError("response_envelope_missing")
    signed = json.loads(b64decode(token))
    envelope = signed.get("envelope", {})
    if envelope.get("requestId") != request["requestId"] or envelope.get("audienceDid") != request["callerDid"]:
        raise RuntimeError("response_binding_mismatch")
    if envelope.get("targetResourceDid") != request["resourceDid"] or envelope.get("status") != status:
        raise RuntimeError("response_binding_mismatch")
    if envelope.get("senderDid") != request["resourceDid"] or signed.get("signature", {}).get("verificationMethod") != request.get("resourceVerificationMethodId"):
        raise RuntimeError("response_signer_mismatch")
    if envelope.get("payloadDigest") != digest(response_body):
        raise RuntimeError("response_digest_mismatch")
    parts = str(signed.get("signature", {}).get("value", "")).split(".")
    if len(parts) != 3:
        raise RuntimeError("response_signature_invalid")
    protected, payload, signature = (b64decode(item) for item in parts)
    if json.loads(payload) != envelope:
        raise RuntimeError("response_signature_payload_mismatch")
    try:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
        from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
        x = b64decode(request["resourcePublicJwk"]["x"])
        if len(x) != 32:
            raise ValueError("bad_key")
        Ed25519PublicKey.from_public_bytes(x).verify(signature, parts[0].encode() + b"." + parts[1].encode())
    except Exception as exc:
        raise RuntimeError("response_signature_invalid") from exc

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
    elif fault not in {"none", "replay", "tampered-response", "bypass", "tampered-request"}:
        envelope["fault"] = fault
    return envelope


def header_value(value: dict) -> str:
    return base64.urlsafe_b64encode(
        json.dumps(value, separators=(",", ":")).encode("utf-8")
    ).decode("ascii").rstrip("=")


def a2a_post(request: dict, body: dict, headers: dict) -> tuple[dict, bytes, int, str | None]:
    # Keep the exact default json.dumps serialization used by Hermes' native
    # _http_post_json helper; the signed payload digest covers these bytes.
    payload = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(request["url"], data=payload, headers={"Content-Type": "application/json", **headers}, method="POST")
    try:
        response = urllib.request.urlopen(req, timeout=30)
    except urllib.error.HTTPError as error:
        raw = error.read()
        return (json.loads(raw.decode("utf-8")) if raw else {}, raw, error.code, error.headers.get("x-oan-response-envelope"))
    with response:
        raw = response.read()
        token = response.headers.get("x-oan-response-envelope")
        return json.loads(raw.decode("utf-8")), raw, response.status, token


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

    sdk_httpx = None
    try:
        from mcp.client import streamable_http as mcp_http
        sdk_httpx = getattr(mcp_http, "httpx2", None) or getattr(mcp_http, "httpx", None)
    except ImportError:
        pass
    httpx_module = sdk_httpx or httpx

    class OanTransport(httpx_module.AsyncBaseTransport):
        def __init__(self, inner: httpx_module.AsyncBaseTransport):
            self.inner = inner
            self.last_business_request = None
            self.last_response_envelope = None
            self.last_response_body = None
            self.last_response_status = None

        async def handle_async_request(self, req: httpx.Request) -> httpx.Response:
            body = await req.aread()
            if body:
                try:
                    message = json.loads(body)
                except json.JSONDecodeError as exc:
                    raise RuntimeError("hermes_mcp_invalid_json") from exc
            else:
                message = {}
            method = message.get("method", req.method.lower())
            is_business = method == "tools/call"
            # The SDK sends initialize and tools/call as different HTTP requests.
            # Only the business call uses the caller-supplied request id.
            rid = request["requestId"] if is_business else "hermes-init-" + uuid.uuid4().hex
            envelope = envelope_for(request, body, rid)
            headers = dict(req.headers)
            headers["x-oan-envelope"] = header_value(envelope)
            headers["x-oan-request-id"] = rid
            headers.setdefault("content-type", "application/json")
            outgoing = httpx_module.Request(req.method, req.url, headers=headers, content=body)
            response = await self.inner.handle_async_request(outgoing)
            if is_business:
                content, response_token = split_response_proof(
                    await response.aread(),
                    response.headers.get("x-oan-response-envelope"),
                )
                self.last_business_request = (outgoing, body)
                self.last_response_envelope = response_token
                if request.get("fault") == "tampered-response":
                    content = content[:-1] + bytes([content[-1] ^ 1]) if content else b"x"
                self.last_response_body = content
                self.last_response_status = response.status_code
                return httpx_module.Response(response.status_code, headers=response.headers, content=content, request=outgoing)
            return response

        async def aclose(self) -> None:
            await self.inner.aclose()

        async def replay_business(self) -> bool:
            if not self.last_business_request:
                return False
            outgoing, body = self.last_business_request
            duplicate = httpx_module.Request(outgoing.method, outgoing.url, headers=dict(outgoing.headers), content=body)
            response = await self.inner.handle_async_request(duplicate)
            try:
                await response.aread()
                return response.status_code >= 400
            finally:
                await response.aclose()

    transport = OanTransport(httpx_module.AsyncHTTPTransport())
    client = httpx_module.AsyncClient(transport=transport, timeout=30)
    try:
        async with streamable_http_client(request["url"], http_client=client) as streams:
            async with ClientSession(streams[0], streams[1]) as session:
                await session.initialize()
                result = await session.call_tool("record", {"value": str(request.get("value", ""))})
                if transport.last_response_body is not None:
                    verify_response(request, transport, transport.last_response_body, transport.last_response_status)
                if getattr(result, "isError", getattr(result, "is_error", False)):
                    raise RuntimeError("mcp_transport_failed")
                if request.get("fault") == "replay" and not await transport.replay_business():
                    return {"ok": True, "attempts": 2}
                if request.get("fault") == "replay":
                    return {"ok": False, "errorCode": "replay_detected", "attempts": 2}
                return {"ok": True, "attempts": 1, "responseEnvelope": transport.last_response_envelope}
    finally:
        await client.aclose()


def main() -> None:
    request = json.load(sys.stdin)
    if request["action"] == "a2a":
        body = make_body(request)
        payload = json.dumps(body).encode("utf-8")
        rid = request["requestId"]
        headers = {
            "A2A-Version": "1.0",
            "x-oan-envelope": header_value(envelope_for(request, payload, rid)),
            "x-oan-request-id": rid,
        }
        try:
            _, raw, status, token = a2a_post(request, body, headers)
            if request.get("fault") == "replay":
                if status >= 400:
                    print(json.dumps({"ok": False, "errorCode": "hermes_transport_failed"}))
                    return
                _, _, second_status, _ = a2a_post(request, body, headers)
                print(json.dumps({"ok": False if second_status >= 400 else True, "attempts": 2, "errorCode": "replay_detected" if second_status >= 400 else "replay_accepted"}))
                return
            if status >= 400:
                print(json.dumps({"ok": False, "errorCode": "runtime_verification_failed"}))
                return
            if not token:
                print(json.dumps({"ok": False, "errorCode": "response_envelope_missing"}))
                return
            response_raw = raw
            if request.get("fault") == "tampered-response":
                response_raw = raw[:-1] + bytes([raw[-1] ^ 1]) if raw else b"x"
            try:
                verify_response({**request, "requestId": request["requestId"]}, type("Response", (), {"last_response_envelope": token})(), response_raw, status)
            except RuntimeError as error:
                print(json.dumps({"ok": False, "errorCode": str(error)}))
                return
            print(json.dumps({"ok": True, "attempts": 1}))
        except Exception as exc:
            print(json.dumps({"ok": False, "errorCode": str(exc) or "hermes_transport_failed"}))
        return
    try:
        print(json.dumps(asyncio.run(mcp_call(request))))
    except Exception as exc:
        print(json.dumps({"ok": False, "errorCode": str(exc) or "hermes_transport_failed"}))


if __name__ == "__main__":
    main()
