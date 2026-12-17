"""A small ordered ledger. Never evaluate expressions from a deck as code."""
from decimal import Decimal, DecimalException, ROUND_HALF_UP, localcontext
import operator
import re

OPS = {"+": operator.add, "-": operator.sub, "*": operator.mul, "/": operator.truediv}


def literal(value):
    if type(value) not in (int, float) or not -9007199254740991 <= value <= 9007199254740991:
        raise ValueError("expected a finite number in the safe range")
    return Decimal(str(value))


def ledger(rows):
    if not isinstance(rows, list):
        raise ValueError("deck.model must be a list")
    values = {}
    with localcontext() as ctx:
        ctx.prec = 36
        for i, row in enumerate(rows, 1):
            name = row.get("id") if isinstance(row, dict) else None
            if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*", name) or name in values:
                raise ValueError(f"model row {i}: missing, invalid or duplicate id")
            try:
                if "value" in row:
                    if "op" in row or "args" in row or not isinstance(row.get("source"), str) or not row["source"].strip():
                        raise ValueError("provide one input with its source or assumption")
                    value = literal(row["value"])
                else:
                    args, op = row.get("args"), row.get("op")
                    if not isinstance(op, str) or op not in OPS or not isinstance(args, list) or len(args) != 2:
                        raise ValueError("use + - * / and two operands")
                    a, b = (values[x] if isinstance(x, str) else literal(x) for x in args)
                    value = OPS[op](a, b)
                if not value.is_finite() or abs(value) > 9007199254740991:
                    raise ValueError("result outside safe range")
                values[name] = value
            except (KeyError, DecimalException, ValueError) as exc:
                raise ValueError(f"model {name}: invalid input, prior reference or calculation ({exc})") from exc
    return values


def expected(fact, values):
    if "ref" not in fact:
        if any(k in fact for k in ("format", "digits", "group")):
            raise ValueError("formatting needs a model reference")
        return fact.get("value")
    ref = fact["ref"]
    if "value" in fact or not isinstance(ref, str) or ref not in values:
        raise ValueError("use a known model reference without a separate value")
    value = values[ref]
    if "format" not in fact:
        if "digits" in fact or "group" in fact:
            raise ValueError("rounding is for text only")
        return value
    fmt, digits, group = fact["format"], fact.get("digits", 0), fact.get("group", False)
    if (not isinstance(fmt, str) or fmt.count("#") != 1 or type(digits) is not int
            or not 0 <= digits <= 8 or type(group) is not bool):
        raise ValueError("use one #, 0–8 digits and optional boolean group")
    rounded = value.quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP)
    return fmt.replace("#", format(rounded, ("," if group else "") + f".{digits}f"))
