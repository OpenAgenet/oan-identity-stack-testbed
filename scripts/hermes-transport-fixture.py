# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
"""Native Hermes A2A transport fixture, explicitly without an LLM/gateway turn.

Runs the pinned upstream adapter and its protocol/security implementation unchanged.
A deterministic handler replaces only the model response for transport interop tests.
"""
import asyncio
import os
import signal
from gateway.config import PlatformConfig
from plugins.platforms.a2a.adapter import A2AAdapter

async def main():
    adapter = A2AAdapter(PlatformConfig(enabled=True))
    async def reply(event):
        await adapter.send(event.source.chat_id, os.environ.get('A2A_AGENT_NAME', 'hermes') + ':transport-fixture', metadata={'notify': True})
    adapter.handle_message = reply
    adapter._message_handler = reply
    stopped = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stopped.set)
    if not await adapter.connect():
        raise RuntimeError('Native Hermes A2A adapter failed to bind')
    try:
        await stopped.wait()
    finally:
        await adapter.disconnect()

asyncio.run(main())
