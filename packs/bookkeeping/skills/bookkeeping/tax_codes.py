"""Tax-inclusive estimate for calendar years. Partial credit requires explicit selection."""
from datetime import date

NEUTRAL = {"exempt", "out", "non_taxable", "zero"}
PURCHASE = {"buy10","buy8"}
PARTIAL = {k+"_partial" for k in PURCHASE}
NONE = {k+"_none" for k in PURCHASE}
CODES = NEUTRAL | PURCHASE | PARTIAL | NONE | {"sale10","sale8"}


def credit(row):
    """None means hold. Percentages from NTA invoice Q&A 113, including 2026 changes."""
    day, code = row.get("date"), row.get("tax")
    try:
        if date.fromisoformat(day).isoformat() != day or code not in CODES:
            return None
    except (TypeError,ValueError):
        return None
    if code in NEUTRAL:
        return 0
    if day < "2019-10-01":
        return None  # Old rates and transitional supplies require separate review.
    if code in PARTIAL:
        if day < "2023-10-01" or not isinstance(row.get("partner"),str) or not row["partner"].strip():
            return None
        for end, percent in (("2026-10-01",80),("2028-10-01",70),("2030-10-01",50),("2031-10-01",30)):
            if day < end:
                return percent
        return None  # Select no credit or another confirmed exception.
    return 0 if code in NONE else 100
