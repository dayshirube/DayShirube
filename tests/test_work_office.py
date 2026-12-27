"""Round-trip Office documents without external tools or a live model."""
from io import BytesIO
from pathlib import Path
import sys
import unittest
from zipfile import ZipFile
from xml.etree import ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_files
import work_office as office


def modify(raw, changes):
    out = BytesIO()
    with ZipFile(BytesIO(raw)) as archive, ZipFile(out, "w") as new:
        parts = {name:archive.read(name) for name in archive.namelist()}
        for name, change in changes.items():
            parts[name] = change(parts[name]) if callable(change) else change
        for name, data in parts.items():
            new.writestr(name,data)
    return out.getvalue()


class WorkOffice(unittest.TestCase):
    def test_real_packages_with_office_reader_and_escaped_values(self):
        for ext in office.FORMATS:
            with self.subTest(ext=ext):
                raw = office.create(ext, "# Sales & service\nWest\n# Retail\nEast")
                with ZipFile(BytesIO(raw)) as archive:
                    for name in archive.namelist():
                        ET.fromstring(archive.read(name))
                    body = getattr(chat_files, "_"+ext[1:])(archive)
                    self.assertIn("Sales & service", body)
                    self.assertIn("East", body)
                    if ext == ".pptx":
                        self.assertIn("ppt/slides/slide2.xml",archive.namelist())
                original = office.process(raw,ext)
                updated = original.replace("West","North & South")
                edited = office.process(raw, ext, updated)
                self.assertEqual(office.process(edited, ext),updated)
                with ZipFile(BytesIO(raw)) as old, ZipFile(BytesIO(edited)) as new:
                    self.assertEqual(len([k for k in old.namelist() if old.read(k)!=new.read(k)]),1)
                for invalid in (updated.splitlines()[0],updated+"\nX.1\tInjected","\n".join(reversed(updated.splitlines()))):
                    with self.assertRaises(ValueError):
                        office.process(raw,ext,invalid)

    def test_excel_numeric_values_text_and_shared_strings(self):
        path = "xl/worksheets/sheet1.xml"
        raw = office.create(".xlsx", "Name\tValue\n001\t42\n=1+1\t-2.5")
        with ZipFile(BytesIO(raw)) as archive:
            sheet = ET.fromstring(archive.read(path))
            self.assertFalse(sheet.findall(".//{*}f"))
            self.assertEqual(sheet.find(".//{*}c[@r='B2']/{*}v").text,"42")
            self.assertEqual(sheet.find(".//{*}c[@r='A2']").get("t"),"inlineStr")
        data = modify(raw, {
            "xl/workbook.xml":lambda s:s.replace(b"<sheets>",b"<workbookProtection/><sheets>"),
            "xl/sharedStrings.xml":f'<sst xmlns="{office.X}"><si><t>Same</t></si></sst>',
            path:f'<worksheet xmlns="{office.X}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c>'
                 '<c r="B1" t="s"><v>0</v></c><c r="C1" s="1"><v>42</v></c><c r="D1"><f>C1*2</f><v>84</v></c>'
                 '</row><row r="2" hidden="1"><c r="A2"><v>123</v></c></row></sheetData></worksheet>'})
        original = office.process(data,".xlsx")
        self.assertEqual(original,"S1.A1\tSame\nS1.B1\tSame\nS1.C1:n\t42")
        with self.assertRaises(ValueError):
            office.process(data,".xlsx",original.replace("42","=1+2"))
        changed = original.replace("Same","New",1).replace("42","35")
        edited = office.process(data,".xlsx",changed)
        self.assertEqual(office.process(edited,".xlsx"),changed)
        with ZipFile(BytesIO(edited)) as archive:
            sheet = ET.fromstring(archive.read(path))
            self.assertEqual(sheet.find(".//{*}f").text,"C1*2")
            self.assertEqual(sheet.find(".//{*}c[@r='C1']").get("s"),"1")

    def test_excluded_packages(self):
        raw = office.create(".xlsx","Test")
        for changes in ({"xl/vbaProject.bin":b"macro"},
                        {"xl/workbook.xml":lambda b:b.replace(b"<sheets>",b'<workbookProtection lockStructure="1"/><sheets>')},
                        {"_rels/.rels":lambda b:b.replace(b"Id=",b'TargetMode="External" Id=')},
                        {"xl/workbook.xml":b"<!DOCTYPE x><x/>"},
                        {"../outside":b"unknown"}):
            with self.assertRaises(ValueError):
                office.process(modify(raw,changes),".xlsx")
        with self.assertRaises(ValueError):
            office.process(b"not a package",".docx")
        with self.assertRaises(ValueError):
            office.process(raw,".pptx")
