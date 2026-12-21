/* Formulas in the Word export (docs-word.js) as Word equations, so they can be edited in Word.
 * KaTeX (math.js) turns the TeX into MathML, and the common parts become docx equation objects:
 * fractions, powers and indices, roots, sums and integrals with limits, functions like sin, and limits under or over.
 * Anything else becomes plain equation text, and a formula KaTeX cannot read stays as the TeX it was written in. */
"use strict";

const WMATH_SKIP = new Set(["\u2061", "\u2062", "\u2063", "\u2064"]);   // invisible function application and times
const WMATH_NARY = { "∑": "MathSum", "∫": "MathIntegral" };
// The body of a sum or a function runs up to the next of these
const WMATH_BREAK = new Set(["+", "−", "-", "=", "<", ">", "≤", "≥", "≠", "≈", ",", ";", "±", "∓", "→", "⇒", "⟹", "\\"]);
const wmathStops = new WeakSet();
const WMATH_LIMIT = new Set(["lim", "limsup", "liminf", "max", "min", "sup", "inf", "argmax", "argmin"]);
// A function name such as sin or lim (KaTeX writes it as one <mi> or <mo> of letters)
const wmathName = (el) => {
  if (el?.localName === "mrow") {   // <mrow><mi>lim</mi><mo>(function application)</mo></mrow>
    const seen = [...el.children].filter((c) => !WMATH_SKIP.has(c.textContent.trim()));
    return seen.length === 1 ? wmathName(seen[0]) : null;
  }
  const t = (el?.localName === "mi" || el?.localName === "mo") && el.textContent.trim();
  return t && /^[A-Za-z]{2,}$/.test(t) ? t : null;
};

function wordMathXml(tex, display) {
  if (!window.katex) return null;
  try {
    const html = katex.renderToString(tex, { output: "mathml", displayMode: display, throwOnError: true, trust: false, strict: "ignore", maxSize: 20, maxExpand: 500 });
    const math = new DOMParser().parseFromString(html, "text/html").querySelector("math");
    return math?.querySelector(":scope > semantics")?.firstElementChild || math;
  } catch { return null; }
}

// One MathML element → a list of docx equation parts. "Waiting" parts (a sum, an integral or a function
// name) take the element that follows them as their body; wordMathList fills that in.
function wordMathNode(D, el) {
  if (el.nodeType === 3) { const t = el.textContent.trim(); return t ? [new D.MathRun(t)] : []; }
  if (el.nodeType !== 1) return [];
  const tag = el.localName, kids = [...el.children];
  const text = () => [...el.textContent].filter((c) => !WMATH_SKIP.has(c)).join("");
  const at = (i) => (kids[i] ? wordMathList(D, [kids[i]]) : []);
  const nary = (base) => {
    const op = base.localName === "mo" && WMATH_NARY[base.textContent.trim()];
    return op && D[op] ? op : null;
  };
  switch (tag) {
    case "mi": {
      const t = text();
      if (wmathName(el)) return [{ wait: "func", name: [new D.MathRun(t)] }];   // sin, log, lim …
      return t ? [new D.MathRun(t)] : [];
    }
    case "mn": case "mtext": case "ms": { const t = text(); return t ? [new D.MathRun(t)] : []; }
    case "mo": {
      const t = text();
      if (WMATH_NARY[t] && D[WMATH_NARY[t]]) return [{ wait: WMATH_NARY[t] }];
      if (wmathName(el)) return [{ wait: "func", name: [new D.MathRun(t)] }];
      if (!t) return [];
      const run = new D.MathRun(t);
      if (WMATH_BREAK.has(t)) wmathStops.add(run);
      return [run];
    }
    case "mspace": return [new D.MathRun(" ")];
    case "mphantom": case "annotation": case "annotation-xml": return [];
    case "mfrac": return [new D.MathFraction({ numerator: at(0), denominator: at(1) })];
    case "msqrt": return [new D.MathRadical({ children: wordMathList(D, kids) })];
    case "mroot": return [new D.MathRadical({ children: at(0), degree: at(1) })];
    case "msup": case "msub": case "msubsup": case "munder": case "mover": case "munderover": {
      const under = tag === "msub" || tag === "msubsup" || tag === "munder" || tag === "munderover";
      const over = tag === "msup" || tag === "mover" || tag === "msubsup" || tag === "munderover";
      const lower = under ? at(1) : undefined, upper = over ? at(tag === "msup" || tag === "mover" ? 1 : 2) : undefined;
      const op = nary(kids[0]);
      if (op) return [{ wait: op, subScript: lower, superScript: upper }];
      const fn = wmathName(kids[0]);
      if (fn) {   // lim_{n→∞} and max_x take the limit under the name; log_2 and sin^2 keep their scripts
        let name = [new D.MathRun(fn)];
        if (WMATH_LIMIT.has(fn) && lower && !upper) name = [new D.MathLimitLower({ children: name, limit: lower })];
        else if (lower && upper) name = [new D.MathSubSuperScript({ children: name, subScript: lower, superScript: upper })];
        else if (lower) name = [new D.MathSubScript({ children: name, subScript: lower })];
        else if (upper) name = [new D.MathSuperScript({ children: name, superScript: upper })];
        return [{ wait: "func", name }];
      }
      const base = at(0);
      if (tag.startsWith("ms")) {
        if (lower && upper) return [new D.MathSubSuperScript({ children: base, subScript: lower, superScript: upper })];
        return [lower ? new D.MathSubScript({ children: base, subScript: lower }) : new D.MathSuperScript({ children: base, superScript: upper })];
      }
      let out = base;
      if (lower) out = [new D.MathLimitLower({ children: out, limit: lower })];
      if (upper) out = [new D.MathLimitUpper({ children: out, limit: upper })];
      return out;
    }
    case "mtable": {   // matrices and aligned lines: rows as text, in the order they were written
      const rows = [...el.querySelectorAll(":scope > mtr, :scope > mlabeledtr")].map((r) => [...r.children].map((c) => c.textContent.trim()).join("  "));
      return [new D.MathRun(rows.join("; "))];
    }
    default: return wordMathList(D, kids.length ? kids : [...el.childNodes]);   // math, mrow, mstyle, mpadded, menclose …
  }
}
function wordMathList(D, nodes) {
  return wordMathJoin(D, nodes.flatMap((n) => wordMathNode(D, n)));
}
// A waiting part takes what follows it, up to the next + = , … (the summand, or the argument of sin)
function wordMathJoin(D, items) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const p = items[i];
    if (!p?.wait) { out.push(p); continue; }
    let j = i + 1;
    while (j < items.length && !wmathStops.has(items[j])) j++;
    const body = wordMathJoin(D, items.slice(i + 1, j));
    i = j - 1;
    if (p.wait === "func") {
      out.push(new D.MathFunction({ name: p.name, children: body.length ? body : [new D.MathRun("")] }));
    } else out.push(new D[p.wait]({ children: body.length ? body : [new D.MathRun("")], subScript: p.subScript, superScript: p.superScript }));
  }
  return out;
}
// A formula element (.md-math, source in data-tex) → a docx Math, or null when it cannot be read
function wordMathEquation(D, el) {
  const tex = el.dataset.tex ?? el.textContent;
  const xml = D.Math && wordMathXml(tex, el.classList.contains("md-math-block"));
  if (!xml) return null;
  try {
    const children = wordMathList(D, [xml]);
    return children.length ? new D.Math({ children }) : null;
  } catch { return null; }
}
