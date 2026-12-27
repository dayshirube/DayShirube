// The finish of a Word file: cover, contents, page numbers, and the look of tables and callouts.
// The cover and the contents come from the comment at the end of the document (tools/doc_proof.py); docs-word.js turns the text into Word parts.
const WORD_INK = "1A1A1A", WORD_SUB = "666666", WORD_ACCENT = "2F5D8A", WORD_LINE = "D9D9D6", WORD_HEAD = "E9EEF4";
const WORD_BOX = { note: ["3572B0", "EDF3FA"], info: ["3572B0", "EDF3FA"], tip: ["2E8B57", "ECF6F0"], success: ["2E8B57", "ECF6F0"], important: ["7A56B8", "F3EFFA"], warning: ["B7791F", "FCF5E6"], caution: ["B83A3A", "FBEEEE"], error: ["B83A3A", "FBEEEE"] };

async function wordFacts(path, text) {
  if (!DOC_FACTS_RE.test(text || "")) return { cover: {}, toc: false };
  const got = await api("/api/document-proof", { path });
  if (got.problem) throw new Error(tr(got.problem) + (got.line ? ` (L${got.line})` : ""));
  return got;
}

// What stands before the text and how its headings move. The first H1 is the title: on a cover it leaves the text, and the other headings move up a level.
function wordPlan(src, path, facts) {
  const tops = src.querySelectorAll("h1"), first = tops[0], cover = facts.cover || {};
  const covered = Object.keys(cover).length > 0;
  return {
    cover: covered ? cover : null, toc: !!facts.toc,
    title: (cover.title || first?.textContent || path.split("/").pop().replace(/\.md$/i, "")).trim(),
    drop: covered ? first : null, shift: covered && tops.length === 1 ? 1 : 0, after: covered ? null : first,
  };
}

function wordCover(D, cover, title) {
  const line = (text, size, spacing, look = {}, more = {}) => new D.Paragraph({ ...more, spacing, children: [new D.TextRun({ text, size, ...look })] });
  const out = [line(cover.to || " ", 24, { after: 0 }, { color: WORD_INK })];
  out.push(line(cover.label || " ", 22, { before: 3000, after: 160 }, { color: WORD_ACCENT, bold: true }));
  out.push(line(title, 56, { after: 200, line: 760, lineRule: D.LineRuleType.AT_LEAST }, { bold: true, color: WORD_INK }, { heading: D.HeadingLevel.TITLE, alignment: D.AlignmentType.LEFT }));
  if (cover.subtitle) out.push(line(cover.subtitle, 26, { after: 200, line: 400 }, { color: WORD_SUB }));
  out.push(new D.Paragraph({ border: { top: { style: D.BorderStyle.SINGLE, size: 12, color: WORD_ACCENT, space: 1 } }, indent: { right: 7200 }, spacing: { before: 200, after: 2400 }, children: [] }));
  for (const text of [cover.date, cover.by]) if (text) out.push(line(text, 24, { after: 80 }, { color: WORD_INK }));
  return out;
}

// Word writes the page numbers when the reader updates the field. A guess could be wrong, so they stay blank until then,
// and as the document has an (empty) answer, Word does not ask to update its fields each time it is opened.
const wordNoPages = () => ({ bookmarks: new Map() });
function wordContents(D, plan) {
  const from = plan.after ? 2 : 1;
  return [
    new D.Paragraph({ spacing: { before: 120, after: 160 }, keepNext: true, children: [new D.TextRun({ text: tr("目次"), bold: true, size: 28, color: WORD_INK })] }),
    new D.TableOfContents(tr("目次"), { hyperlink: true, headingStyleRange: `${from}-${from + 1}`, tabLeader: D.LeaderType.NONE }),
  ];
}

function wordHeading(D, el, plan) {
  const level = Math.max(1, Number(el.tagName[1]) - (plan?.shift || 0));
  return new D.Paragraph({ heading: D.HeadingLevel["HEADING_" + level], keepNext: true, keepLines: true, children: wordRuns(D, el) });
}

// Space around a table: Word needs a paragraph there, and a full empty line is too much.
const wordGap = (D, line) => new D.Paragraph({ spacing: { before: 0, after: 0, line, lineRule: D.LineRuleType.EXACT }, children: [] });

// A callout is a box of one cell, so that lists and pictures inside keep their form.
async function wordCallout(D, el, ctx) {
  const kind = [...el.classList].map((c) => c.replace("mdb-", "")).find((c) => WORD_BOX[c]), [color, fill] = WORD_BOX[kind] || WORD_BOX.note;
  const none = { style: D.BorderStyle.NONE, size: 0, color: "auto" }, inside = await wordBlocks(D, el, { ...ctx, quote: false });
  const label = new D.Paragraph({ keepNext: true, spacing: { after: 40 }, children: [new D.TextRun({ text: el.dataset.label || "", bold: true, color })] });
  return [wordGap(D, 120), new D.Table({
    width: { size: WORD_PAGE_W, type: D.WidthType.DXA }, columnWidths: [WORD_PAGE_W],
    rows: [new D.TableRow({ cantSplit: true, children: [new D.TableCell({
      width: { size: WORD_PAGE_W, type: D.WidthType.DXA }, shading: { type: D.ShadingType.CLEAR, color: "auto", fill },
      margins: { top: 120, bottom: 60, left: 200, right: 200 },
      borders: { top: none, bottom: none, right: none, left: { style: D.BorderStyle.SINGLE, size: 24, color } }, children: [label, ...inside, ...(inside.at(-1) instanceof D.Paragraph ? [] : [new D.Paragraph({ children: [] })])],
    })] })],
  }), wordGap(D, 200)];
}

// "1,240件", "¥30,000", "+12.5%": a column of these in one unit lines up on the right
const WORD_NUMBER = /^[約¥￥$€+\-−△▲]{0,2}\s*\d[\d,]*(?:\.\d+)?\s*([^\d\s]{0,4})$/, WORD_EMPTY = /^[-–—ー―]?$/;
const WORD_TOTAL = /^(?:合計|総計|総額|小計|計|total|sum)$/i;
function wordTableLook(D, trs) {
  const isHead = (r) => !!r.closest("thead") || [...r.children].every((c) => c.tagName === "TH");
  const body = trs.filter((r) => !isHead(r)), column = (i) => body.map((r) => r.children[i]?.textContent.trim() || "").filter((x) => !WORD_EMPTY.test(x));
  const align = [...(trs[0]?.children || [])].map((c, i) => {
    const said = c.getAttribute("align") || c.style.textAlign, values = column(i);
    const units = new Set(values.map((x) => WORD_NUMBER.exec(x)?.[1])), side = said || (units.size === 1 && !units.has(undefined) ? "right" : "");
    return { right: D.AlignmentType.RIGHT, center: D.AlignmentType.CENTER }[side];
  });
  const rule = (size, color) => ({ style: D.BorderStyle.SINGLE, size, color }), none = { style: D.BorderStyle.NONE, size: 0, color: "auto" };
  return {
    align, isHead,
    total: (r) => !isHead(r) && WORD_TOTAL.test(r.children[0]?.textContent.trim() || ""),
    borders: (r) => ({ left: none, right: none, top: rule(isHead(r) ? 8 : 4, isHead(r) ? WORD_ACCENT : WORD_LINE), bottom: r === trs.at(-1) ? rule(8, WORD_ACCENT) : rule(4, WORD_LINE) }),
    keep: (n) => trs.length <= 12 ? n < trs.length - 1 : n === 0,   // a short table stays on one page
  };
}

function wordSections(D, plan, body) {
  const small = (children, alignment) => new D.Paragraph({ alignment, children: [new D.TextRun({ size: 17, color: WORD_SUB, children })] });
  const foot = () => new D.Footer({ children: [small([D.PageNumber.CURRENT, " / ", D.PageNumber.TOTAL_PAGES_IN_SECTION], D.AlignmentType.CENTER)] });
  const head = new D.Header({ children: [small([plan.title], D.AlignmentType.RIGHT)] });
  const margin = { top: 1304, bottom: 1134, left: 1134, right: 1134, header: 600, footer: 500 }, page = { size: { width: 11906, height: 16838 }, margin };
  const text = {
    properties: { page: { ...page, pageNumbers: { start: 1 } }, titlePage: !plan.cover },   // without a cover the title is already on the first page
    headers: plan.cover ? { default: head } : { default: head, first: new D.Header({ children: [new D.Paragraph({ children: [] })] }) },
    footers: plan.cover ? { default: foot() } : { default: foot(), first: foot() },
    children: body,
  };
  return plan.cover ? [{ properties: { page }, children: wordCover(D, plan.cover, plan.title) }, text] : [text];
}
