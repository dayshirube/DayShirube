# Part of tasks.py: what the document viewer asks about a document. The comparison is in tools/doc_proof.py.
#
# Does not run on its own. tasks.py loads the parts in order into one namespace (docs/code-structure.md).
from __future__ import annotations


def document_proof(req):
    """The cover of a document and where its numbers come from. Only files the screen may open are read."""
    import doc_proof
    return doc_proof.check_file(doc_safe_path(str(req.get("path") or ""), {".md", ".markdown"}), ROOT, doc_safe_any)


def document_sync(req):
    """The text of a document with the numbers that follow an Excel file up to date. The screen saves it with /api/md, as an edit."""
    import doc_link
    from doc_proof import Library
    path = doc_safe_path(str(req.get("path") or ""), {".md", ".markdown"})
    text = path.read_bytes().decode("utf-8").replace("\r\n", "\n")
    got = doc_link.plan(text, Library(ROOT, doc_safe_any, path.parent))
    return {"old": text, "new": got["text"], "changes": got["changes"], "open": got["open"]}


def document_sheet(query):
    """An Excel file for reading on the screen: values, formulas, and where the numbers come from."""
    import sheet_book
    return sheet_book.screen(doc_safe_path((query.get("path") or [""])[0], {".xlsx", ".xlsm"}), ROOT, doc_safe_any)
