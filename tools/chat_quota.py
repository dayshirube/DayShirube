"""チャット AI の利用枠エラーと、上限に達したときの引き継ぎ文。"""
import re

PREFERENCE = "chat_auto_handoff"
TARGETS = ("codex", "antigravity")
REASON = "claude_usage_limit"
CODEX_PREFERENCE = "codex_auto_handoff"
CODEX_TARGETS = ("claude", "antigravity")
CODEX_REASON = "codex_usage_limit"


def handoff_choice(profile: dict, agent: str = "claude") -> str:
    prefs = profile.get("preferences") or {}
    if agent == "codex":
        value = prefs.get(CODEX_PREFERENCE)
        return value if value in CODEX_TARGETS else "off"
    value = prefs.get(PREFERENCE)
    if value is True:  # 以前は Codex への引き継ぎだけをオン・オフできた
        return "codex"
    return value if value in TARGETS else "off"


# 構造化されたエラーを出さない版では、終了結果・標準エラーの定型文を使う。
_LIMIT_MESSAGE = re.compile(
    r"^\s*(?:error:\s*)?you['’]ve hit your (?:[\w-]+ )*limit\s*(?:[·.…!]|$)",
    re.IGNORECASE | re.MULTILINE,
)


def reached(result: dict, stderr: str, *, rejected: bool, api_error: bool) -> bool:
    return api_error or (not result["ok"] and (
        rejected or bool(_LIMIT_MESSAGE.search(f'{result.get("text") or ""}\n{stderr}'))
    ))


def codex_reached(result: dict, stderr: str, *, structured: bool) -> bool:
    return not result.get("ok") and (
        structured or bool(_LIMIT_MESSAGE.search(f'{result.get("text") or ""}\n{stderr}'))
    )


CONTINUE = (
    "{source} が利用上限に達したため、この会話を自動で引き継ぎました。"
    "以下の依頼は今回の未完了の依頼です。先に作業記録と現在のファイル・差分を確認し、"
    "すでに行った変更や外部への操作は繰り返さず、未完了の作業から続けてください。"
    "実行済みか判断できない外部への操作は、状態を確認できるまで再実行しないでください。"
)
