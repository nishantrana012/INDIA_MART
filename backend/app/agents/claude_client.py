import base64
import json
import logging
import os
import re
import time
from typing import Any, Callable, Dict, List, Optional

from app.config import load_settings

logger = logging.getLogger("flathunt.claude")

DEFAULT_TIMEOUT_SECONDS = 15.0
MAX_ATTEMPTS = 3


def has_claude_key() -> bool:
    key = os.getenv("ANTHROPIC_API_KEY", "").strip()
    return bool(key and not key.startswith("your_") and len(key) > 10)


def get_configured_model() -> str:
    return load_settings().anthropic_model or "claude-sonnet-4-20250514"


def wrap_untrusted_data(label: str, text: str) -> str:
    safe_label = re.sub(r"[^a-zA-Z0-9_-]", "_", label)
    escaped = (text or "").replace("</untrusted_data>", "&lt;/untrusted_data&gt;")
    return (
        f'<untrusted_data label="{safe_label}">\n'
        f"{escaped}\n"
        "</untrusted_data>"
    )


def _get_anthropic_client():
    if not has_claude_key():
        return None
    from anthropic import Anthropic

    return Anthropic(api_key=os.getenv("ANTHROPIC_API_KEY", "").strip(), timeout=DEFAULT_TIMEOUT_SECONDS, max_retries=0)


def _extract_json_object(raw_text: str) -> Optional[Dict[str, Any]]:
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.DOTALL).strip()
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", cleaned, re.DOTALL)
        if match:
            try:
                parsed = json.loads(match.group(0))
                if isinstance(parsed, dict):
                    return parsed
            except json.JSONDecodeError:
                return None
    return None


def _execute_with_backoff(operation_name: str, fn: Callable[[], Any]) -> Any:
    last_exc: Optional[Exception] = None
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            return fn()
        except Exception as exc:
            last_exc = exc
            logger.warning(
                "Claude call failed",
                extra={"operation": operation_name, "attempt": attempt, "error": str(exc)},
            )
            if attempt < MAX_ATTEMPTS:
                time.sleep(0.4 * (2 ** (attempt - 1)))
    if last_exc is not None:
        logger.error("Claude call exhausted retries", extra={"operation": operation_name, "error": str(last_exc)})
    return None


def call_claude_json(system_prompt: str, user_prompt: str, max_tokens: int = 1200) -> Optional[Dict[str, Any]]:
    client = _get_anthropic_client()
    if client is None:
        return None
    model = get_configured_model()

    def _run():
        response = client.messages.create(
            model=model,
            max_tokens=max_tokens,
            temperature=0.1,
            system=system_prompt,
            messages=[{"role": "user", "content": user_prompt}],
        )
        chunks = [block.text for block in response.content if hasattr(block, "text")]
        return _extract_json_object("\n".join(chunks))

    return _execute_with_backoff("call_claude_json", _run)


def call_claude_text(system_prompt: str, user_prompt: str, max_tokens: int = 900) -> Optional[str]:
    client = _get_anthropic_client()
    if client is None:
        return None
    model = get_configured_model()

    def _run():
        response = client.messages.create(
            model=model,
            max_tokens=max_tokens,
            temperature=0.2,
            system=system_prompt,
            messages=[{"role": "user", "content": user_prompt}],
        )
        chunks = [block.text for block in response.content if hasattr(block, "text")]
        text = "\n".join(chunks).strip()
        return text or None

    return _execute_with_backoff("call_claude_text", _run)


def call_claude_vision_json(
    system_prompt: str,
    user_prompt: str,
    image_bytes: bytes,
    media_type: str = "image/jpeg",
    max_tokens: int = 1200,
) -> Optional[Dict[str, Any]]:
    client = _get_anthropic_client()
    if client is None:
        return None
    model = get_configured_model()
    encoded = base64.b64encode(image_bytes).decode("ascii")

    def _run():
        response = client.messages.create(
            model=model,
            max_tokens=max_tokens,
            temperature=0.1,
            system=system_prompt,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image",
                            "source": {"type": "base64", "media_type": media_type, "data": encoded},
                        },
                        {"type": "text", "text": user_prompt},
                    ],
                }
            ],
        )
        chunks = [block.text for block in response.content if hasattr(block, "text")]
        return _extract_json_object("\n".join(chunks))

    return _execute_with_backoff("call_claude_vision_json", _run)


def call_claude_with_tools(
    system_prompt: str,
    messages: List[Dict[str, Any]],
    tools: List[Dict[str, Any]],
    tool_executor: Callable[[str, Dict[str, Any]], Dict[str, Any]],
    max_turns: int = 6,
    max_tokens: int = 1400,
) -> Optional[Dict[str, Any]]:
    client = _get_anthropic_client()
    if client is None:
        return None
    model = get_configured_model()
    working_messages = list(messages)
    recorded_tool_calls: List[Dict[str, Any]] = []

    for _ in range(max_turns):
        def _step():
            return client.messages.create(
                model=model,
                max_tokens=max_tokens,
                temperature=0.2,
                system=system_prompt,
                tools=tools,
                messages=working_messages,
            )

        response = _execute_with_backoff("call_claude_with_tools", _step)
        if response is None:
            return None

        text_parts: List[str] = []
        tool_uses: List[Any] = []
        assistant_blocks: List[Dict[str, Any]] = []
        for block in response.content:
            block_type = getattr(block, "type", "")
            if block_type == "text":
                text_parts.append(block.text)
                assistant_blocks.append({"type": "text", "text": block.text})
            elif block_type == "tool_use":
                tool_uses.append(block)
                assistant_blocks.append(
                    {
                        "type": "tool_use",
                        "id": block.id,
                        "name": block.name,
                        "input": block.input,
                    }
                )

        if not tool_uses:
            return {
                "text": "\n".join(text_parts).strip(),
                "tool_calls": recorded_tool_calls,
                "degraded": False,
            }

        working_messages.append({"role": "assistant", "content": assistant_blocks})
        tool_results: List[Dict[str, Any]] = []
        for use in tool_uses:
            tool_input = use.input if isinstance(use.input, dict) else {}
            output = tool_executor(use.name, tool_input)
            recorded_tool_calls.append({"name": use.name, "input": tool_input, "output": output})
            tool_results.append(
                {
                    "type": "tool_result",
                    "tool_use_id": use.id,
                    "content": json.dumps(output, default=str),
                }
            )
        working_messages.append({"role": "user", "content": tool_results})

    return {
        "text": "Reached tool execution step limit while answering your request.",
        "tool_calls": recorded_tool_calls,
        "degraded": True,
    }
