"""Offline checks for portable bookkeeping installs without the host vault."""
import re

# Match credential values, never ordinary Stripe transaction IDs or public keys.
_RAW = re.compile(
    r"(?:[rs]k_(?:live|test)_|whsec_)[A-Za-z0-9_-]{12,}"
    r"|(?<![A-Za-z0-9_])sk-[A-Za-z0-9_-]{20,}"
    r"|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}"
    r"|(?i:Bearer\s+)[A-Za-z0-9._~+/=-]{20,}"
    r"|(?i:password|passwd|パスワード|api[_-]?key|secret|token)\s*[:：=]\s*[\"'`]?[^\s`'\"]{12,}"
)


def redact(text):
    return _RAW.sub("[REDACTED]", text)


def check(value):
    if isinstance(value, str):
        if _RAW.search(value):
            raise SystemExit("仕訳に鍵やパスワードらしい文字列が含まれています。取り除いてから保存してください。")
    elif isinstance(value, (list, dict)):
        for item in value.values() if isinstance(value, dict) else value:
            check(item)
