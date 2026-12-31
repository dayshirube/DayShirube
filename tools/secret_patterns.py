"""The shapes of raw secrets, and which of them to hide in what a command printed.

Only the standard library: tools/output_shell.py loads this for every command an AI chat runs.
secrets_vault.py (memos, messages, records) uses the same shapes.
"""
from __future__ import annotations

import re

import env_values

ASCII_NAME = r"[A-Za-z0-9](?:[.-]?[A-Za-z0-9]){0,59}"
NAME_CHAR = r"[A-Za-z0-9ぁ-ゖ゙-ゟァ-ヺー-ヿ々〇㐀-鿿豈-﫿０-９Ａ-Ｚａ-ｚ𠀀-𲎯]"
NAME = rf"{NAME_CHAR}(?:[.-]?{NAME_CHAR}){{0,59}}"
NAME_RE = re.compile(NAME)
# Delimit Unicode names so adjacent prose cannot change a legacy ASCII reference.
REF_RE = re.compile(rf"🔒(?:『({NAME})』|({ASCII_NAME})(?![A-Za-z0-9]|[.-][A-Za-z0-9]))")

# How raw secrets are recognised: [kind (also the suggested name), regex, ignore case]. The value is group v, or the whole match.
# The screens use the same list: after changing it run `python3 tools/secrets_vault.py patterns`, which writes
# app/js/core/secret-patterns.js ((?P< becomes (?<). Write only what both Python and JavaScript accept.
# Stripe keys have no word boundary: a Japanese label can come right before one.
_STRIPE = r"(?P<v>(?:[rs]k_(?:live|test)_|whsec_)[a-zA-Z0-9_-]{12,})"
STRIPE_VALUE = re.compile(_STRIPE)
# Not a value: already hidden, a placeholder, a variable, a type name
_NOT = (r"(?!\[REDACTED\]|🔒|[•●*]{3}|<[\w -]+>|\$\{|\$[A-Za-z_]\w*(?=[\s\"'`]|$)|process\.env|os\.(?:environ|getenv)"
        r"|(?:string|str|required|optional|undefined|null|none|true|false)(?=[\s,;\"'`)}\]]|$))")
PATTERNS: list[tuple[str, str, bool]] = [
    ("stripe-key", _STRIPE, False),
    ("private-key", r"(?P<v>-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----)", False),
    ("github-token", r"(?P<v>\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}))", False),
    ("gitlab-token", r"(?P<v>\bglpat-[A-Za-z0-9_.-]{20,})", False),
    ("npm-token", r"(?P<v>\bnpm_[A-Za-z0-9]{36})", False),
    ("aws-access-key", r"(?P<v>\b(?:AKIA|ASIA)[A-Z0-9]{16}\b)", False),
    ("slack-token", r"(?P<v>\bxox[abposr]-[A-Za-z0-9-]{10,})", False),
    ("api-key", r"(?<![A-Za-z0-9_])(?P<v>sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,})", False),
    ("google-api-key", r"(?P<v>\bAIza[0-9A-Za-z_-]{35})", False),
    ("atlassian-token", r"(?P<v>\bATATT[A-Za-z0-9_=-]{40,})", False),
    ("jwt", r"(?P<v>\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})", False),
    ("url-password", r"\b[a-z][a-z0-9+.-]{1,20}://[^\s:/@\"'`]{0,100}:" + _NOT + r"(?P<v>[^\s@/\"'`]{3,200})@", True),
    ("json-secret", r"[\"'][\w-]{0,40}(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[\"']\s*:\s*[\"']"
     + _NOT + r"(?P<v>[^\s\"']{8,})[\"']", True),
    ("azure-key", r"(?:AccountKey|SharedAccessKey|Password|Pwd)=" + _NOT + r"(?P<v>[^;\s`]{8,})", True),
    ("sas-token", r"[?&]sig=(?P<v>[A-Za-z0-9%+/=]{20,})", False),
    ("bearer-token", r"\bBearer\s+(?P<v>[A-Za-z0-9._~+/=-]{20,})", False),
    ("password", r"(?:password|passwd|pwd|(?<![A-Za-z])pw|パスワード|パスワ－ド|暗証番号)\s*[:：=]\s*`?" + _NOT + r"(?P<v>[^\s`]{4,})", True),
    # A sentence ("パスワードは abc12345 です"): letters and digits together, so that "8文字以上" or "必須" is not a value
    ("password", r"(?:パスワード|暗証番号|(?<![A-Za-z])(?:password|passwd|pw))\s*(?:は|が|\bis\b)\s*[「『\"'`]?(?=[!-~]*[0-9])(?=[!-~]*[A-Za-z])"
     r"(?!https?:|v?\d+(?:\.\d+)+|(?:argon2|bcrypt|scrypt|pbkdf2|sha|aes)[\w-]*)(?P<v>[!-.0-_a-~]{6,})", True),
    ("pin", r"暗証番号\s*(?:は|が)\s*(?P<v>\d{4,8})(?!\d)", False),
    ("token", r"(?<![A-Za-z0-9])(?:token|secret|api[_-]?key|client[_-]?secret|access[_-]?key|secret[_-]?key|private[_-]?key)\s*[:：=]\s*`?[\"']?"
     + _NOT + r"(?P<v>[^\s`'\"]{12,})", True),
    ("card-number", r"(?<![\w.-])(?P<v>(?:4\d{3}|5[1-5]\d{2}|2[2-7]\d{2}|35\d{2}|6011)([ -]?)\d{4}\2\d{4}\2\d{4}|3[47]\d{2}([ -]?)\d{6}\3\d{5})(?![\w-])", False),
]
_COMPILED = [(k, re.compile(p, re.I if ci else 0)) for k, p, ci in PATTERNS]
# What a text must hold (after casefold) for a shape to be possible at all, in the order of PATTERNS: a conversation is
# millions of characters and almost none of them are near a secret. No word here has an "i", because a regular expression
# that ignores case also takes "ı" for it. None: always look.
_NEEDS: list[tuple[str, ...] | None] = [
    ("k_live_", "k_test_", "whsec_"), ("private key-----",), ("ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_"),
    ("glpat-",), ("npm_",), ("akia", "asia"), ("xox",), ("sk-",), ("aiza",), ("atatt",), ("eyj",), ("://",),
    ("passw", "pwd", "secret", "token", "key"), ("key=", "password=", "pwd="), ("sig=",), ("bearer",),
    ("pw", "passw", "パスワ", "暗証番号"), ("pw", "passw", "パスワード", "暗証番号"), ("暗証番号",), ("token", "secret", "key"), None,
]
_ANY = re.compile("|".join(sorted({re.escape(w) for needs in _NEEDS if needs for w in needs})))
_CARD = re.compile(r"\d{4}[ -]?\d{4}")
_SHORTEST = 7   # "pw:abcd"


def _card(text: str) -> bool:
    """A card number has a check digit. Test numbers such as 4242 4242 4242 4242 are not secrets."""
    digits = [int(c) for c in text if c.isdigit()]
    total = sum(d if i % 2 == 0 else d * 2 - 9 * (d > 4) for i, d in enumerate(reversed(digits)))
    return total % 10 == 0 and len(set(digits)) > 3


def find_raw(text: str) -> list[dict]:
    """本文の中の生の秘密: [{kind, start, end}]（値の位置）。参照・重なりは除く"""
    if len(text) < _SHORTEST:
        return []
    low = text.casefold()
    named, card = _ANY.search(low), _CARD.search(text)
    if not named and not card:
        return []
    hits, taken = [], []
    for m in REF_RE.finditer(text):
        taken.append((m.start(), m.end()))
    for (kind, rx), needs in zip(_COMPILED, _NEEDS):
        if not card if needs is None else not named or not any(w in low for w in needs):
            continue
        for m in rx.finditer(text):
            g = "v" if "v" in rx.groupindex and m.group("v") else 0
            a, b = m.start(g), m.end(g)
            if any(a < y and x < b for x, y in taken) or kind == "card-number" and not _card(text[a:b]):
                continue
            taken.append((a, b))
            hits.append({"kind": kind, "start": a, "end": b})
    return sorted(hits, key=lambda h: h["start"])


# ---------- What a command printed ----------
# Commands show source code far more often than secrets, and a program often prints a key's name next to an expression.
# So the shapes that go by a name ("password: …") need a value that can be one. The shapes with their own mark stay as they are.
HIDDEN = env_values.HIDDEN
_NAMED = {"password", "token", "json-secret", "azure-key", "url-password"}
_WORD = r"[A-Za-z_$][\w$]*"
_CODE = re.compile(
    r"(?:~|\.{0,2})/|[a-z][a-z0-9+.-]*://"          # a path (PWD=/work), an address
    r"|[$%{(<\[*\\|)}\],;:]"                        # a variable, a template, a regular expression, closing marks
    rf"|{_WORD}(?:(?:\.|\?\.|::|->){_WORD})*[\[(]"    # a call or an index
    rf"|{_WORD}(?:(?:\.|\?\.|::|->)[A-Za-z_$]+)+(?:[,;:)}}\]]|$)"   # an attribute
    r"|[A-Za-z_]+[,;)}\]]+$", re.I)                  # a bare word inside an expression
_PLACEHOLDER = re.compile(r"dummy|example|sample|placeholder|change[-_]?me|\byour[-_]|x{4,}|\.{3}|…|(.)\1{5,}|"
                          r"^(?:\w*[-_])?(?:password|passwd|pwd|pw|pass|token|secret|key)s?$", re.I)


# The place in a list or the last change seen: an AI sends it back to get the rest.
_PAGING = re.compile(r"(?:page|next|prev(?:ious)?|continuation|cursor|sync|delta)[-_ ]?token[\"']?\s*[:=]\s*[\"']?$", re.I)


def _value(kind: str, line: str, a: int, b: int) -> tuple[int, int] | None:
    """Where the value of a named secret is in its line, or None when the text is not a value."""
    quote = line[a] if line[a] in "\"'" else line[a - 1] if a and line[a - 1] in "\"'" else ""
    if line[a] in "\"'":
        a += 1
    if _PAGING.search(line[max(0, a - 60):a]):
        return None
    end = line.find(quote, a) if quote else -1
    if end >= 0:   # a quoted value may hold spaces
        b = end
    value = line[a:b]
    if sum(map(str.isalnum, value)) < 4 or not value.isascii() or _PLACEHOLDER.search(value) or not quote and _CODE.match(value):
        return None
    if quote and re.match(r"[$%{<(\\]|[a-z]+://|(?:~|\.{0,2})/", value):
        return None
    return a, b


_KEY_LINE = re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")
_KEY_ONE_LINE = re.compile(r"(-----BEGIN [A-Z ]*PRIVATE KEY-----)(?:\\[nr]|[ \t])*[A-Za-z0-9+/=]{16}.*?(?=-----END [A-Z ]*PRIVATE KEY-----|$)")
_KEY_BODY = re.compile(r"(?<![A-Za-z0-9+/=])[A-Za-z0-9+/=]{16,}\s*$")
_KEY_LAST = re.compile(r"\s*(?:\d+\s+)?\S*[A-Za-z0-9+/=]\s*$")
_KEY_HEAD = re.compile(r"(?:Proc-Type|DEK-Info)\b|\s*$")


def _hide(line: str) -> str:
    """One line without its secrets (private keys that span lines are up to Output)."""
    parts, pos = [], 0
    if "PRIVATE KEY-----" in line:
        line = _KEY_ONE_LINE.sub(rf"\1{HIDDEN}", line)
    for hit in find_raw(line):
        a, b = hit["start"], hit["end"]
        if hit["kind"] == "private-key" or a < pos:
            continue
        if hit["kind"] in _NAMED:
            place = _value(hit["kind"], line, a, b)
            if place is None:
                continue
            a, b = place
        parts += [line[pos:a], HIDDEN]
        pos = b
    return "".join(parts) + line[pos:] if parts else line


# A cheap first look: most output has none of these and skips the shapes above.
_WORDS = ("key", "pass", "pwd", "pw", "token", "secret", "sig=", "bearer", "://", "パスワ", "暗証", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_", "glpat", "npm_",
          "akia", "asia", "xox", "sk-", "sk_", "aiza", "atatt", "eyj")
_DIGITS = re.compile(r"[2-6]\d{3}[ -]?\d{4,6}[ -]?\d")


def _maybe(text: str) -> bool:
    low = text.lower()
    return any(w in low for w in _WORDS) or _DIGITS.search(text) is not None


class Output:
    """Hide secrets in output that arrives in pieces. feed() returns what is ready; an unfinished line waits."""
    LIMIT = 256 * 1024   # a longer line is handled in parts

    def __init__(self, keep_lines: bool = False, env: env_values.Known | None = None):
        self.env = env   # the .env files the command names
        self.keep_lines = keep_lines   # give every line of a private key a mark, so that line numbers stay right
        self.rest = b""      # the unfinished line
        self.shown = b""     # what idle() already gave of it
        self.key = 0         # inside a private key: 1 before its body, 2 in it

    def feed(self, data: bytes) -> bytes:
        data = self.rest + data
        cut = max(data.rfind(b"\n"), data.rfind(b"\r")) + 1
        if not cut and len(data) > self.LIMIT:
            cut = max(data.rfind(b" ", -4096), data.rfind(b",", -4096)) + 1 or len(data)
        self.rest = data[cut:]
        return self._new(data[:cut]) if cut else b""

    def idle(self) -> bytes:
        """The unfinished line so far, for a prompt or a progress mark. The rest of it is still checked together with this part."""
        if not self.rest or self.key:
            return b""
        safe, shown = self._clean(self.rest), self.shown
        if not safe.startswith(shown):
            return b""
        self.shown = safe
        return safe[len(shown):]

    def close(self) -> bytes:
        data, self.rest = self.rest, b""
        return self._new(data) if data else b""

    def _new(self, data: bytes) -> bytes:
        shown, self.shown = self.shown, b""
        safe = self._clean(data)
        return safe[len(shown):] if safe.startswith(shown) else b"\n" + safe

    def _clean(self, data: bytes) -> bytes:
        try:
            text = data.decode("utf-8", "surrogateescape")
            if not self.key and not self.env and ".env" not in text and not _maybe(text):
                return data
            return "".join(self._line(x) for x in re.split(r"(?<=[\n\r])", text) if x).encode("utf-8", "surrogateescape")
        except Exception:
            return f"{HIDDEN} (DayShirube could not check this output)\n".encode()

    def _line(self, line: str) -> str:
        if self.key:
            if "-----END " in line:
                self.key = 0
            elif _KEY_BODY.search(line) or self.key == 2 and _KEY_LAST.match(line) or self.key == 1 and _KEY_HEAD.match(line):
                first, self.key = self.key == 1 and _KEY_BODY.search(line), 2 if self.key == 2 or _KEY_BODY.search(line) else 1
                return HIDDEN + line[len(line.rstrip("\r\n")):] if first or self.keep_lines else ""
            else:
                self.key = 0
        if _KEY_LINE.search(line) and _KEY_LINE.search(line).end() == len(line.rstrip()):
            self.key = 1
        if self.env:
            line = self.env.line(line)
        if ".env" in line:
            line = env_values.hide_hit(line)
        return _hide(line) if _maybe(line) else line


def hide_output(text: str, keep_lines: bool = False, env: env_values.Known | None = None) -> str:
    output = Output(keep_lines, env)
    data = text.encode("utf-8", "surrogatepass")
    return (output.feed(data) + output.close()).decode("utf-8", "surrogatepass")
