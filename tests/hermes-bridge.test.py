# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
"""Unit tests for deterministic Hermes-to-OAN bridge helpers."""
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("hermes_oan_bridge", ROOT / "scripts" / "hermes-oan-bridge.py")
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(MODULE)


class HermesBridgeTests(unittest.TestCase):
    def setUp(self):
        self.request = {
            "action": "mcp",
            "callerDid": "did:oan:HmxwA:caller1111111111111111111111111111111",
            "resourceDid": "did:oan:HmxwA:target111111111111111111111111111111",
            "requestId": "business-1",
            "value": "record-value",
        }

    def test_digest_is_over_exact_wire_bytes(self):
        body = b'{"b":2,"a":1}'
        self.assertNotEqual(MODULE.digest(body), MODULE.digest(b'{"a":1,"b":2}'))

    def test_business_and_initialization_request_ids_are_distinct(self):
        body = json.dumps(MODULE.make_body(self.request), separators=(",", ":")).encode()
        business = MODULE.envelope_for(self.request, body, self.request["requestId"])
        initialization = MODULE.envelope_for(self.request, body, "hermes-init-unique")
        self.assertEqual(business["requestId"], "business-1")
        self.assertEqual(initialization["requestId"], "hermes-init-unique")
        self.assertNotEqual(business["requestId"], initialization["requestId"])
        self.assertEqual(business["payloadDigest"], MODULE.digest(body))

    def test_fault_mutations_preserve_wire_digest_binding(self):
        body = b'{"jsonrpc":"2.0","method":"tools/call"}'
        clean = MODULE.envelope_for(self.request, body, "business-1")
        altered = MODULE.envelope_for(dict(self.request, fault="tampered-request"), body, "business-1")
        self.assertEqual(clean["payloadDigest"], MODULE.digest(body))
        self.assertEqual(altered["payloadDigest"], "sha256:" + "0" * 64)

    def test_wrong_audience_and_identity_are_explicit(self):
        body = b"{}"
        wrong_audience = MODULE.envelope_for(dict(self.request, fault="wrong-audience"), body, "r1")
        wrong_identity = MODULE.envelope_for(dict(self.request, fault="wrong-identity"), body, "r2")
        self.assertEqual(wrong_audience["audienceDid"], self.request["callerDid"])
        self.assertEqual(wrong_identity["subjectDid"], self.request["resourceDid"])

    def test_stream_response_proof_is_removed_from_mcp_payload(self):
        payload = b'event: message\ndata: {"ok":true}\n\n'
        body = payload + b'\nevent: oan-response-proof\ndata: c2lnbmVk\n\n'
        business, token = MODULE.split_response_proof(body, None)
        self.assertEqual(business, payload)
        self.assertEqual(token, "c2lnbmVk")

    def test_header_response_proof_remains_backward_compatible(self):
        payload = b'{"ok":true}'
        business, token = MODULE.split_response_proof(payload, "header-proof")
        self.assertEqual(business, payload)
        self.assertEqual(token, "header-proof")


if __name__ == "__main__":
    unittest.main()
