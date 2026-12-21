"""Deck-wide checks for supporting slides and repeated claims."""
from decimal import Decimal
from calculations import expected, ledger
import math
import re
import unicodedata


def _matches(actual, expected):
    if isinstance(expected, str):
        if not isinstance(actual, str):
            return False
        # Keep units, ignore full-width digits. Do not match 60万円 inside 160万円.
        expected_text = unicodedata.normalize("NFKC", expected.strip())
        start = r"(?<![\d.,+−-])" if expected_text[0].isdigit() else ""
        end = r"(?![\d.,])" if expected_text[-1].isdigit() else ""
        return bool(re.search(start + re.escape(expected_text) + end, unicodedata.normalize("NFKC", actual)))
    if isinstance(expected, Decimal):
        return type(actual) in (int, float) and Decimal(str(actual)) == expected
    return type(actual) in (int, float) and actual == expected


def _lookup(slides, path):
    node = slides
    for key in path.split("."):
        if isinstance(node, dict):
            node = node.get(key)
        elif isinstance(node, list) and key.isdecimal() and len(key) < 8 and int(key) < len(node):
            node = node[int(key)]
        else:
            return None
    return node


def check_story(deck, draft):
    slides = deck.get("slides") or []
    by_id = {s.get("id"): s for s in slides}
    seen = set()
    errors = []
    for i, s in enumerate(slides, 1):
        if "appendixFor" not in s:
            if seen:
                errors.append(f"slide {i}: put all supporting slides after the main presentation")
            continue
        ref = s["appendixFor"]
        parent = by_id.get(ref) if isinstance(ref, str) and ref else None
        if not parent or "appendixFor" in parent or parent.get("kind") in ("title", "section") or s.get("kind") in ("title", "section"):
            errors.append(f"slide {i}: appendixFor must link two content slides, starting from a main slide")
            continue
        if ref in seen:
            errors.append(f"slide {i}: {ref} already has a supporting slide")
        seen.add(ref)
    if any("argument" in s for s in slides):
        for s in slides:
            if s.get("kind") in ("title", "section", "agenda") and "argument" not in s:
                continue
            argument = s.get("argument")
            if not isinstance(argument, dict) or any(
                    not isinstance(v, str) or not v.strip() for v in
                    [s.get("question")] + [argument.get(k) for k in ("evidence", "objection", "criterion")]):
                errors.append(f"{s.get('id')}: provide question, evidence, objection and criterion")
    try:
        values = ledger(deck.get("model", []))
    except ValueError as exc:
        return errors + [str(exc)]
    targets = {**by_id, "$qa": deck.get("qa"), "$deck": {"goal": deck.get("goal")}}
    facts = deck.get("facts", [])
    if not isinstance(facts, list):
        return errors + ["deck.facts must be a list"]
    for i, fact in enumerate(facts, 1):
        if not isinstance(fact, dict):
            errors.append(f"fact {i}: expected value and at")
            continue
        try:
            value = expected(fact, values)
        except ValueError as exc:
            errors.append(f"fact {i}: {exc}")
            continue
        paths = fact.get("at")
        valid = ((isinstance(value, str) and value.strip()) or isinstance(value, Decimal) or type(value) is int
                 or (type(value) is float and math.isfinite(value)))
        if not valid or not isinstance(paths, list) or not paths or not all(isinstance(p, str) and "." in p for p in paths):
            errors.append(f"fact {i}: give a number or phrase and a list of slide fields")
            continue
        for path in paths:
            origin = by_id.get(path.split(".", 1)[0])
            if draft and origin and not origin.get("body") and ".body." in path:
                continue
            if not _matches(_lookup(targets, path), value):
                errors.append(f"fact {i}: {path} must match {value!r}; recheck the source and related slides")
    return errors


def verify_links(archive, slides):
    """Verify the actual presentation package, including return links after reordering."""
    import posixpath
    from xml.etree import ElementTree as ET

    if not any(s.get("appendixFor") for s in slides):
        return
    numbers = {s["id"]: i for i, s in enumerate(slides, 1)}
    jumps = {}
    for i, slide in enumerate(slides, 1):
        if slide.get("appendixFor"):
            parent = numbers[slide["appendixFor"]]
            jumps[parent], jumps[i] = i, parent
    rel_id = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
    for i, slide in enumerate(slides, 1):
        root = ET.fromstring(archive.read(f"ppt/slides/slide{i}.xml"))
        if (root.get("show") in ("0", "false")) != bool(slide.get("appendixFor")):
            raise ValueError(f"slide {i}: incorrect slide show visibility")
        if i not in jumps:
            continue
        rels = ET.fromstring(archive.read(f"ppt/slides/_rels/slide{i}.xml.rels"))
        targets = {rel.get("Id") for rel in rels if rel.get("Type", "").endswith("/slide")
                   and posixpath.normpath(posixpath.join("/ppt/slides", rel.get("Target", "")))
                   == f"/ppt/slides/slide{jumps[i]}.xml"}
        if not any(link.get(rel_id) in targets and link.get("action") == "ppaction://hlinksldjump"
                   for link in root.findall(".//{*}hlinkClick")):
            raise ValueError(f"slide {i}: missing PowerPoint link to slide {jumps[i]}")
