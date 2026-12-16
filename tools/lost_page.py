"""The page shown when the browser leaves the app for an address that fails.

The Mac app has no address bar or back button, so a bare error page leaves the user stuck.
"""
from __future__ import annotations

import html

TEXT = {
    "ja": ("ページを開けませんでした", "リンク先が見つからないか、ここでは開けません。", "DayShirube に戻る"),
    "en": ("This page could not be opened", "The link's destination was not found or cannot be opened here.", "Back to DayShirube"),
}

PAGE = """<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title><style>
:root {{ color-scheme: light dark; }}
body {{ margin: 0; min-height: 100vh; display: grid; place-items: center; background: light-dark(#f7fafc, #15191e);
  color: light-dark(#1d2733, #e6eaef); font-family: system-ui, "Hiragino Sans", "Meiryo UI", sans-serif; }}
main {{ max-width: 30rem; padding: 2rem; text-align: center; line-height: 1.7; }}
h1 {{ margin: 0 0 .5rem; font-size: 1.35rem; }}
p {{ margin: 0 0 1.5rem; overflow-wrap: anywhere; }}
small {{ display: block; margin-top: 1.5rem; opacity: .65; }}
a {{ display: inline-block; padding: .65rem 1.5rem; border-radius: 10px; background: light-dark(#1d2733, #e6eaef);
  color: light-dark(#fff, #15191e); font-weight: 600; text-decoration: none; }}
a:focus-visible {{ outline: 3px solid #4c8dd6; outline-offset: 3px; }}
</style></head><body><main><h1>{title}</h1><p>{reason}</p>
<a href="/" autofocus onclick="if (history.length > 1) {{ history.back(); return false; }}">{back}</a>
<small>{code}</small></main></body></html>
"""


def wanted(command: str, headers) -> bool:
    """True for a top-level page load on this PC. Frames, API calls and the phone entrance keep their own errors."""
    return (command == "GET" and "text/html" in (headers.get("Accept") or "")
            and headers.get("Sec-Fetch-Dest") in (None, "document")
            and not headers.get("X-Focus") and not headers.get("X-Bridge-Remote"))


def render(code: int, reason: str | None, language: str) -> bytes:
    lang = language if language in TEXT else "en"
    title, default, back = TEXT[lang]
    return PAGE.format(lang=lang, title=title, reason=html.escape(str(reason or default)), back=back, code=int(code)).encode("utf-8")
