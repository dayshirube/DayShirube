"""Validate slide diagrams before writing the deck or generating thumbnails."""
import math


def label(value):
    return isinstance(value, str) and bool(value.strip()) and len(value.split("\n")) <= 2


def number(value):
    # Integers must also survive the handoff to JavaScript without rounding.
    return ((type(value) is int and abs(value) <= 2**53 - 1)
            or (type(value) is float and math.isfinite(value)))


def check_strategy(kind, body):
    if kind == "sensitivity":
        # Hours are per month. Whole numbers keep labels and cross-runtime arithmetic exact.
        for field in ("budgetYen", "months"):
            if type(body.get(field)) is not int or not 1 <= body[field] <= 2**53 - 1:
                return [f"{field} needs a positive integer"]
        for field in ("saved", "added"):
            axis = body.get(field)
            if (not isinstance(axis, list) or not 2 <= len(axis) <= 5
                    or not all(type(n) is int and 0 <= n <= (2**53 - 1) // body["months"] for n in axis)
                    or axis != sorted(set(axis))):
                return [f"{field} needs 2 to 5 ascending, distinct nonnegative whole hours"]
        cases = body.get("cases")
        if not isinstance(cases, list) or len(cases) != 2:
            return ["sensitivity needs two cases"]
        cells = set()
        for case in cases:
            if (not isinstance(case, dict) or not label(case.get("label")) or "\n" in case["label"]
                    or any(type(case.get(k)) is not int or case[k] not in body[k] for k in ("saved", "added"))):
                return ["each case needs a single-line label and a saved/added pair on the grid"]
            cells.add((case["saved"], case["added"]))
        if len(cells) != 2 or cases[0]["label"].strip() == cases[1]["label"].strip():
            return ["choose two distinct cases and labels"]
        if "unitCostMultiple" in body:
            # Compare before rounding the yen-per-hour figures in the two callouts.
            a, b = (case["saved"] - case["added"] for case in cases)
            multiple = body["unitCostMultiple"]
            if (min(a, b) <= 0 or not number(multiple) or multiple <= 0
                    or not math.isclose(a / b, multiple, rel_tol=1e-12)):
                return ["unitCostMultiple must equal case B cost per hour divided by A (positive hours only)"]
        return []

    options = kind == "options"
    field = "options" if options else "stages"
    fields = ("name", "cost", "benefit", "constraint") if options else ("when", "owner", "test", "go", "hold")
    rows = body.get(field)
    limit = 4 if options else 3
    if not isinstance(rows, list) or not 2 <= len(rows) <= limit:
        return [f"{field} needs 2 to {limit} entries"]
    for i, row in enumerate(rows, 1):
        if not isinstance(row, dict) or not all(label(row.get(k)) for k in fields):
            return [f"{field} {i} needs {', '.join(fields)} (up to two lines each)"]
        if not options and ("\n" in row["when"] or "\n" in row["owner"]):
            return [f"stage {i}: keep when and owner on one line each"]
    names = [row[fields[0]].strip() for row in rows]
    if len(set(names)) != len(names):
        return [f"{field} needs distinct labels"]
    if options:
        if "recommend" in body and body["recommend"] not in [row["name"] for row in rows]:
            return ["recommend must name an existing option or be omitted"]
        if not label(body.get("switchIf")):
            return ["supply switchIf (when to reconsider or what is missing)"]
    return []


def check_diagram(kind, body):
    if kind in {"options", "sensitivity", "gates"}:
        return check_strategy(kind, body)
    errors = []
    if kind == "causal":
        if not label(body.get("trigger")):
            errors.append("causal needs a trigger")
        paths = body.get("paths")
        if not isinstance(paths, list) or not 2 <= len(paths) <= 3:
            return errors + ["causal needs 2 or 3 paths"]
        for i, path in enumerate(paths, 1):
            if not isinstance(path, dict) or not all(label(path.get(k)) for k in ("via", "effect", "measure")):
                errors.append(f"path {i}: supply via, effect and measure (one or two lines each)")
            elif not isinstance(path.get("risk", False), bool):
                errors.append(f"path {i}: risk must be a boolean")
        return errors

    if not label(body.get("root")):
        errors.append("tree needs a root label")
    if "headers" in body:
        headers = body["headers"]
        if not isinstance(headers, list) or len(headers) != 3 or not all(label(h) and "\n" not in h for h in headers):
            errors.append("tree headers must be three single-line labels")
    branches = body.get("branches")
    if not isinstance(branches, list) or not 2 <= len(branches) <= 4:
        return errors + ["tree needs 2 to 4 branches"]
    numeric = "total" in body or "unit" in body
    if numeric and not (number(body.get("total")) and label(body.get("unit")) and "\n" not in body["unit"]):
        errors.append("numeric tree needs a finite total and a shared unit")

    def check_sum(name, parent, children):
        values = [row.get("value") for row in children if isinstance(row, dict)]
        if any(isinstance(row, dict) and "unit" in row and row["unit"] != body.get("unit")
               for row in children):
            errors.append(f"{name}: use the same unit throughout the tree")
        if not numeric:
            if any(isinstance(row, dict) and "value" in row for row in children):
                errors.append(f"{name}: supply total and unit for a numeric tree")
        elif len(values) != len(children) or not all(number(v) for v in values):
            errors.append(f"{name}: every item needs a signed number")
        elif number(parent):
            try:
                actual = math.fsum(values)
            except OverflowError:
                errors.append(f"{name}: sum exceeds numeric range")
                return
            if not math.isclose(actual, parent, rel_tol=0, abs_tol=1e-9):
                errors.append(f"{name}: sum is {actual:g}, expected {parent}")

    check_sum("root", body.get("total"), branches)
    rows = 0
    for i, part in enumerate(branches, 1):
        name = f"branch {i}"
        if not isinstance(part, dict) or not label(part.get("label")):
            errors.append(f"{name}: missing label")
            continue
        if "leaves" not in part:
            rows += 1
            if not label(part.get("detail")):
                errors.append(f"{name}: supply a detail or leaves")
            continue
        leaves = part["leaves"]
        if "detail" in part or not isinstance(leaves, list) or not 2 <= len(leaves) <= 3:
            errors.append(f"{name}: use 2 or 3 leaves instead of a detail")
            continue
        rows += len(leaves)
        if not all(isinstance(leaf, dict) and label(leaf.get("label")) for leaf in leaves):
            errors.append(f"{name}: every leaf needs a label")
        check_sum(name, part.get("value"), leaves)
    if rows > 6:
        errors.append("tree exceeds 6 end rows; split it without dropping branches")
    return errors
