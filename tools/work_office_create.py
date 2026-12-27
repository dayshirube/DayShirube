"""Generate editable OOXML packages from reviewed text, without an Office installation."""
from __future__ import annotations

from io import BytesIO
import re
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile

BASE = "http://schemas.openxmlformats.org/"
REL = BASE + "officeDocument/2006/relationships"
W = BASE + "wordprocessingml/2006/main"
X = BASE + "spreadsheetml/2006/main"
P = BASE + "presentationml/2006/main"
A = BASE + "drawingml/2006/main"
FORMATS = {".docx": "Word", ".xlsx": "Excel", ".pptx": "PowerPoint"}
MAIN = {".docx": "word/document.xml", ".xlsx": "xl/workbook.xml", ".pptx": "ppt/presentation.xml"}
NUMBER = re.compile(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?")


def relationships(items):
    rows = "".join(f'<Relationship Id="rId{i}" Type="{REL}/{kind}" Target="{path}"/>'
                   for i, (kind, path) in enumerate(items, 1))
    return f'<Relationships xmlns="{BASE}package/2006/relationships">{rows}</Relationships>'


def create(ext, text):
    parts = {".docx": word, ".xlsx": excel, ".pptx": slides}[ext](text)
    parts["_rels/.rels"] = ("", relationships([("officeDocument", MAIN[ext])]))
    types = [f'<Types xmlns="{BASE}package/2006/content-types">',
             '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
             '<Default Extension="xml" ContentType="application/xml"/>']
    out = BytesIO()
    with ZipFile(out, "w", ZIP_DEFLATED) as archive:
        for path, (kind, body) in parts.items():
            if kind:
                types.append(f'<Override PartName="/{path}" ContentType="application/vnd.openxmlformats-officedocument.{kind}+xml"/>')
            archive.writestr(path, body.encode())
        archive.writestr("[Content_Types].xml", "".join(types) + "</Types>")
    return out.getvalue()


def word(text):
    paragraphs = []
    for line in text.splitlines():
        match = re.match(r"^(#{1,3})\s+(.+)", line)
        level = len(match[1]) if match else 0
        content = match[2] if match else line
        size = (23, 40, 31, 26)[level]
        color = ("253448", "153759", "006F72", "245070")[level]
        props = f'<w:keepNext/><w:spacing w:before="210" w:after="120"/><w:outlineLvl w:val="{level-1}"/>' if level else '<w:spacing w:after="100" w:line="320"/>'
        paragraphs.append(f'<w:p><w:pPr>{props}</w:pPr><w:r><w:rPr>{"<w:b/>" if level else ""}'
                          f'<w:color w:val="{color}"/><w:sz w:val="{size}"/></w:rPr>'
                          f'<w:t xml:space="preserve">{escape(content)}</w:t></w:r></w:p>')
    return {MAIN[".docx"]: ("wordprocessingml.document.main",
            f'<w:document xmlns:w="{W}"><w:body>{"".join(paragraphs)}</w:body></w:document>')}


def column(n):
    result = ""
    while n:
        n, remainder = divmod(n-1, 26)
        result = chr(65 + remainder) + result
    return result


def excel(text):
    rows = []
    widths = {}
    for i, line in enumerate(text.splitlines(), 1):
        cells = []
        for j, value in enumerate(line.split("\t"), 1):
            widths[j] = min(56, max(widths.get(j, 14), 3 + 2 * len(value)))
            numeric = NUMBER.fullmatch(value) and len(value) <= 15
            data = f'<v>{value}</v>' if numeric else f'<is><t xml:space="preserve">{escape(value)}</t></is>'
            cells.append(f'<c r="{column(j)}{i}" s="{int(i == 1)}" t="{"n" if numeric else "inlineStr"}">{data}</c>')
        rows.append(f'<row r="{i}">{"".join(cells)}</row>')
    cols = "".join(f'<col min="{i}" max="{i}" width="{width}" customWidth="1"/>' for i,width in widths.items())
    return {
        MAIN[".xlsx"]: ("spreadsheetml.sheet.main", f'<workbook xmlns="{X}" xmlns:r="{REL}">'
                        '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
        "xl/_rels/workbook.xml.rels": ("", relationships([("worksheet","worksheets/sheet1.xml"), ("styles","styles.xml")])),
        "xl/worksheets/sheet1.xml": ("spreadsheetml.worksheet", f'<worksheet xmlns="{X}"><sheetViews><sheetView workbookViewId="0">'
                                     '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
                                     f'<cols>{cols}</cols><sheetData>{"".join(rows)}</sheetData></worksheet>'),
        "xl/styles.xml": ("spreadsheetml.styles", f'<styleSheet xmlns="{X}">'
                          '<fonts count="2"><font><sz val="11"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/></font></fonts>'
                          '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
                          '<fill><patternFill patternType="solid"><fgColor rgb="FF155466"/></patternFill></fill></fills>'
                          '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
                          '<cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs>'
                          '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')}


def theme():
    names = "dk1 lt1 dk2 lt2 accent1 accent2 accent3 accent4 accent5 accent6 hlink folHlink".split()
    colors = "142C43 FFFFFF 264054 F0F6FA 007C80 205483 EDAC40 5A619B 1D7849 A54D32 165FBD 8041A0".split()
    palette = "".join(f'<a:{k}><a:srgbClr val="{v}"/></a:{k}>' for k,v in zip(names, colors))
    fonts = "".join(f'<a:{k}Font><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:{k}Font>'
                    for k in ("major", "minor"))
    fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    line = f'<a:ln w="12700">{fill}</a:ln>'
    effect = '<a:effectStyle><a:effectLst/></a:effectStyle>'
    return (f'<a:theme xmlns:a="{A}" name="DayShirube"><a:themeElements><a:clrScheme name="Coast">{palette}</a:clrScheme>'
            f'<a:fontScheme name="Office">{fonts}</a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>{fill*3}</a:fillStyleLst>'
            f'<a:lnStyleLst>{line*3}</a:lnStyleLst><a:effectStyleLst>{effect*3}</a:effectStyleLst>'
            f'<a:bgFillStyleLst>{fill*3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>')


def box(title, lines):
    i, y, h, size, color = (2, 440000, 1560000, 3200, "FFFFFF") if title else (3, 2330000, 4090000, 2100, "153759")
    fill = '<a:solidFill><a:srgbClr val="155466"/></a:solidFill>' if title else '<a:noFill/>'
    paragraphs = "".join(f'<a:p><a:pPr><a:spcAft><a:spcPts val="850"/></a:spcAft></a:pPr>'
                         f'<a:r><a:rPr sz="{size}" b="{int(title)}"><a:solidFill><a:srgbClr val="{color}"/></a:solidFill>'
                         f'</a:rPr><a:t>{escape(line)}</a:t></a:r></a:p>' for line in lines)
    return (f'<p:sp><p:nvSpPr><p:cNvPr id="{i}" name="Text {i}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
            f'<p:spPr><a:xfrm><a:off x="520000" y="{y}"/><a:ext cx="11152000" cy="{h}"/></a:xfrm>'
            f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{fill}</p:spPr>'
            f'<p:txBody><a:bodyPr lIns="300000" anchor="{"ctr" if title else "t"}"><a:normAutofit/></a:bodyPr>'
            f'<a:lstStyle/>{paragraphs}</p:txBody></p:sp>')


def slides(text):
    pages = []
    for line in text.splitlines():
        if not line.strip():
            continue
        if not pages or line.startswith("# ") or len(pages[-1]) >= 7:
            pages.append([])
        pages[-1].append(line.removeprefix("# ").strip())
    ns = f'xmlns:p="{P}" xmlns:a="{A}" xmlns:r="{REL}"'
    tree = ('<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/>'
            '</p:nvGrpSpPr><p:grpSpPr/>')
    end = '</p:spTree></p:cSld>'
    colors = ' '.join(f'accent{i}="accent{i}"' for i in range(1,7))
    parts = {
        "ppt/theme/theme1.xml": ("theme", theme()),
        "ppt/slideMasters/slideMaster1.xml": ("presentationml.slideMaster",
            f'<p:sldMaster {ns}>{tree}{end}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" {colors} hlink="hlink" folHlink="folHlink"/>'
            '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>'),
        "ppt/slideMasters/_rels/slideMaster1.xml.rels": ("", relationships([("slideLayout", "../slideLayouts/slideLayout1.xml"), ("theme","../theme/theme1.xml")])),
        "ppt/slideLayouts/slideLayout1.xml": ("presentationml.slideLayout", f'<p:sldLayout {ns} type="blank">{tree}{end}</p:sldLayout>'),
        "ppt/slideLayouts/_rels/slideLayout1.xml.rels": ("", relationships([("slideMaster","../slideMasters/slideMaster1.xml")]))}
    rels = [("slideMaster","slideMasters/slideMaster1.xml")]
    ids = []
    for i, page in enumerate(pages, 1):
        ids.append(f'<p:sldId id="{255+i}" r:id="rId{i+1}"/>')
        rels.append(("slide", f"slides/slide{i}.xml"))
        shapes = box(True, page[:1]) + (box(False, page[1:]) if len(page)>1 else "")
        parts[f"ppt/slides/slide{i}.xml"] = ("presentationml.slide", f'<p:sld {ns}>{tree}{shapes}{end}</p:sld>')
        parts[f"ppt/slides/_rels/slide{i}.xml.rels"] = ("", relationships([("slideLayout","../slideLayouts/slideLayout1.xml")]))
    parts[MAIN[".pptx"]] = ("presentationml.presentation.main",
        f'<p:presentation {ns}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
        f'<p:sldIdLst>{"".join(ids)}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/>'
        '<p:notesSz cx="6858000" cy="9144000"/></p:presentation>')
    parts["ppt/_rels/presentation.xml.rels"] = ("", relationships(rels))
    return parts
