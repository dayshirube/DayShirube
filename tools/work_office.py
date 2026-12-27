"""Read and patch only identified text runs and scalar cells in a bounded Office package."""
from __future__ import annotations

from io import BytesIO
import posixpath
import re
from xml.dom import minidom
from xml.parsers.expat import ExpatError
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
from zlib import error as ZipError

from work_office_create import A, W, X, P, REL, FORMATS, MAIN, NUMBER, create

MAX_BYTES = 10 * 1024 * 1024
INVALID = "このOffice資料は処理できません。保護・外部参照・容量を確認してください。"
INSTRUCTIONS = {
    "Word": "Write a title starting with # and section headings with ##. One paragraph per line.",
    "Excel": "Return a table with a header row. Separate cells with tabs and rows with newlines. No formulas.",
    "PowerPoint": "Start EACH slide title with '# '. Follow with 1 to 6 concise lines per slide. No other markup.",
}


def hint(document):
    if not document or document["format"] not in INSTRUCTIONS:
        return ""
    if document["mode"] == "edit":
        return ("Return every supplied line in the exact order with the exact ID and tab prefix. "
                "Edit values only, preserving numeric types. Never add or remove IDs, tabs or lines. ")
    return INSTRUCTIONS[document["format"]] + " "


def values(text):
    result = {}
    for line in text.splitlines():
        key, sep, value = line.partition("\t")
        if not sep or key in result or not value.strip() or "\t" in value:
            raise ValueError(INVALID)
        result[key] = value
    return result


def validate(document, output):
    if not document or document["format"] not in INSTRUCTIONS:
        return
    if document["mode"] == "edit":
        old, new = values(document["original"]), values(output)
        if list(old) != list(new):
            raise ValueError(INVALID)
        for key, value in new.items():
            if key.endswith(":n") and value != old[key] and (not NUMBER.fullmatch(value) or len(value)>15):
                raise ValueError(INVALID)
    elif document["format"] == "Excel":
        rows = output.splitlines()
        if len(rows) > 1000 or any(row.count("\t") >= 100 for row in rows):
            raise ValueError(INVALID)
    elif document["format"] == "PowerPoint":
        if len(output.splitlines()) > 300:
            raise ValueError(INVALID)


def xml(raw):
    if len(raw) > 4 * 1024 * 1024 or b"\0" in raw or b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
        raise ValueError(INVALID)
    return minidom.parseString(raw.decode("utf-8-sig"))


def nodes(root, ns, tag):
    return root.getElementsByTagNameNS(ns, tag)


def content(node):
    return "".join(c.data for c in node.childNodes if c.nodeType == c.TEXT_NODE)


def replace_text(node, value):
    if node.firstChild:
        node.firstChild.data = value
    else:
        node.appendChild(node.ownerDocument.createTextNode(value))
    if value != value.strip() and node.localName == "t":
        node.setAttribute("xml:space", "preserve")


def package(raw, ext):
    if len(raw) > MAX_BYTES:
        raise ValueError(INVALID)
    with ZipFile(BytesIO(raw)) as archive:
        entries = archive.infolist()
        if len(entries)>1500 or sum(i.file_size for i in entries)>32*1024*1024:
            raise ValueError(INVALID)
        parts = {}
        seen = set()
        for item in entries:
            key = item.filename.lower()
            if (key in seen or key.startswith("/") or "\\" in key or ".." in key.split("/")
                    or item.flag_bits & 1 or item.compress_type not in (ZIP_STORED, ZIP_DEFLATED)
                    or any(x in key for x in ("vbaproject", "activex/", "embeddings/", "_xmlsignatures/", "externallinks/"))):
                raise ValueError(INVALID)
            seen.add(key)
            data = archive.read(item)
            if key.endswith(".rels"):
                rels = xml(data)
                if any(r.getAttribute("TargetMode").lower()=="external" for r in rels.documentElement.childNodes if r.nodeType==r.ELEMENT_NODE):
                    raise ValueError(INVALID)
            if key.endswith(".xml"):
                if key == "[content_types].xml" and b"macroenabled" in data.lower():
                    raise ValueError(INVALID)
                if re.search(rb"<(?:[\w.-]+:)?(?:documentProtection|sheetProtection|instrText|fldSimple)\b", data):
                    raise ValueError(INVALID)
                if key == "xl/workbook.xml" and b"workbookProtection" in data:
                    for protection in nodes(xml(data), X, "workbookProtection"):
                        if protection.hasAttributes():
                            raise ValueError(INVALID)
            parts[item.filename] = data
    if MAIN[ext] not in parts or any(path in parts for path in MAIN.values() if path != MAIN[ext]):
        raise ValueError(INVALID)
    return parts


def ordered(parts, ext):
    if ext == ".docx":
        yield "W", MAIN[ext]
        return
    main = MAIN[ext]
    root, name = main.split("/")
    rels = xml(parts[f"{root}/_rels/{name}.rels"])
    links = {r.getAttribute("Id"):r.getAttribute("Target") for r in rels.documentElement.childNodes if r.nodeType==r.ELEMENT_NODE}
    ns, tag, prefix = (P, "sldId", "ppt/slides/") if ext == ".pptx" else (X, "sheet", "xl/worksheets/")
    for i, node in enumerate(nodes(xml(parts[main]), ns, tag), 1):
        if node.getAttribute("state") in ("hidden", "veryHidden"):
            continue
        path = posixpath.normpath(posixpath.join(root, links[node.getAttributeNS(REL,"id")])).lstrip("/")
        if not path.startswith(prefix):
            raise ValueError(INVALID)
        yield f"S{i}", path


def text_runs(doc, ns):
    if doc.documentElement.getAttribute("show") in ("0", "false"):
        return
    for i, para in enumerate(nodes(doc, ns, "p"), 1):
        for j, node in enumerate(nodes(para, ns, "t"), 1):
            if nodes(node.parentNode, ns, "vanish") or node.parentNode.localName != "r":
                continue
            yield f"P{i}.{j}", node, content(node)


def cells(doc, shared):
    hidden = [(int(c.getAttribute("min")),int(c.getAttribute("max"))) for c in nodes(doc,X,"col")
              if c.getAttribute("hidden") in ("1","true")]
    for c in nodes(doc, X, "c"):
        ref, kind = c.getAttribute("r"), c.getAttribute("t")
        if (nodes(c,X,"f") or c.parentNode.getAttribute("hidden") in ("1","true")
                or not re.fullmatch(r"[A-Z]{1,3}[1-9]\d{0,6}", ref)):
            continue
        index = 0
        for letter in ref.rstrip("0123456789"):
            index = index*26 + ord(letter)-64
        if any(lo<=index<=hi for lo,hi in hidden):
            continue
        if kind == "inlineStr":
            ts = nodes(c,X,"t")
            if len(ts)==1:
                yield ref, ts[0], content(ts[0])
            continue
        vs = nodes(c,X,"v")
        if not vs:
            continue
        v = vs[0]
        if kind=="s":
            ts = nodes(shared[int(content(v))],X,"t")
            if len(ts)==1:
                yield ref, c, content(ts[0])
        elif kind in ("", "n"):
            yield ref+":n", v, content(v)
        elif kind=="str":
            yield ref, v, content(v)


def patch(node, value):
    if node.localName != "c":
        replace_text(node,value)
        return
    # Do not mutate a shared string: other cells may refer to the same entry.
    prefix = node.prefix + ":" if node.prefix else ""
    inline = node.ownerDocument.createElementNS(X,prefix+"is")
    run = node.ownerDocument.createElementNS(X,prefix+"t")
    replace_text(run,value)
    inline.appendChild(run)
    node.replaceChild(inline,nodes(node,X,"v")[0])
    node.setAttribute("t","inlineStr")


def process(raw, ext, output=None):
    try:
        parts = package(raw, ext)
        shared = nodes(xml(parts["xl/sharedStrings.xml"]), X, "si") if "xl/sharedStrings.xml" in parts else []
        replacements = values(output) if output is not None else {}
        lines = {}
        total = 0
        visited = set()
        for label, path in ordered(parts, ext):
            if path in visited:
                raise ValueError(INVALID)
            visited.add(path)
            doc = xml(parts[path])
            rows = cells(doc, shared) if ext==".xlsx" else text_runs(doc,W if ext==".docx" else A)
            changed = False
            for ref, node, text in rows:
                if not text.strip() or any(x in text for x in ("\t","\n","\r")):
                    continue
                key = f"{label}.{ref}"
                total += len(key)+len(text)+2
                if key in lines or total>8001:
                    raise ValueError(INVALID)
                lines[key] = text
                if key in replacements and replacements[key]!=text:
                    patch(node,replacements[key])
                    changed = True
            if changed:
                parts[path] = doc.toxml(encoding="utf-8")
            doc.unlink()
        if not lines:
            raise ValueError(INVALID)
        original = "\n".join(k+"\t"+v for k,v in lines.items())
        if output is None:
            return original
        validate(dict(format=FORMATS[ext], mode="edit", original=original),output)
        stream = BytesIO()
        with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
            for path, data in parts.items():
                archive.writestr(path,data)
        return stream.getvalue()
    except (BadZipFile, ZipError, ExpatError, IndexError, KeyError, AttributeError, ValueError, RuntimeError, OSError, EOFError):
        raise ValueError(INVALID) from None
