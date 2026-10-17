# Copyright (c) 2026 OpenAgenet contributors
# Initial author: JINLIANG XU
# Email: jlxufly@gmail.com
"""Exercise the pinned Hermes native Skill and terminal tools, without an LLM."""
import contextlib
import io
import json
import os
import shlex
import sys
from pathlib import Path

sys.path.insert(0, os.environ["OAN_HERMES_ROOT"])
request = json.load(sys.stdin)
with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
    from tools.skills_tool import skill_view
    from tools.terminal_tool import terminal_tool
    viewed = json.loads(skill_view("oan-community-skill", preprocess=False))
    if not viewed.get("success", not viewed.get("error")):
        raise RuntimeError("native_skill_load_failed")
    if request["action"] == "load":
        result = {"loaded": True}
    else:
        command = "OAN_LAB_IDENTITY_CONFIG=" + shlex.quote(request["config"]) + " " + shlex.join(request["argv"])
        native = json.loads(terminal_tool(command, timeout=30, workdir=request["cwd"]))
        # Hermes terminal redacts JWT-shaped strings, including public JWS proofs.
        # Use CLI's public JSON output file so the native tool does not rewrite it.
        # This file contains public transcript/status only, never a private identity.
        result = json.loads(Path(request["outputPath"]).read_text(encoding="utf-8"))
print(json.dumps(result, ensure_ascii=False))
