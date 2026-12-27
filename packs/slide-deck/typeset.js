// Text sizing shared by the screen and the .pptx: how many lines a text takes, the largest size that
// still fits, and a box width that breaks lines at a readable place. It only returns numbers, so the
// objects of a slide keep their order (hand edits in slide.canvas point at that order).
(function () {
"use strict";
const LINE = 1.35;       // line height / font size
const ASCII = /[\x00-\x7f]/;

// Width in em: CJK = 1, ASCII ≈ 0.55.
const ems = (s) => [...String(s ?? "")].reduce((k, ch) => k + (ASCII.test(ch) ? 0.55 : 1), 0);
const perLine = (w, size) => Math.max(1, (w * 72 * 0.97) / size);
const countLines = (text, w, size) => String(text ?? "").split("\n")
  .reduce((n, part) => n + Math.max(1, Math.ceil(ems(part) / perLine(w, size))), 0);
const textHeight = (text, w, size) => countLines(text, w, size) * size * LINE / 72;

// The largest size from max down to min that ok(size) accepts; min when none does.
function largest(max, min, ok) {
  for (let size = max; size > min; size -= 1) if (ok(size)) return size;
  return min;
}

// Whether the last line holds only a character or two ("...片付け / る").
function stranded(text, w, size) {
  const total = ems(text), per = perLine(w, size);
  if (String(text ?? "").includes("\n") || total <= per) return false;
  const last = total % per;
  return last > 0 && last < Math.min(4, per * 0.35);
}

// A closer width for placing one break: Latin letters and spaces differ too much for the flat 0.55.
const closeEms = (s) => [...s].reduce((k, ch) => k + (!ASCII.test(ch) ? 1 : ch === " " ? 0.3 : /[A-Z%@&]/.test(ch) ? 0.68 : /[ijlt.,:;!|()\[\]'-]/.test(ch) ? 0.33 : 0.57), 0);

// Where to break a text that takes two lines of "per" em: after punctuation or a space, else where a phrase
// starts (kana followed by kanji, katakana or an opening bracket). Returns the width in em, or 0.
function breakWidth(value, per) {
  const total = ems(value);
  let best = 0, cost = Infinity;
  for (let i = 1; i < value.length; i += 1) {
    const prev = value[i - 1], next = value[i], pause = /[、。，：\s]/.test(prev);
    if (/\s/.test(next) || /[、。，：）」』】!?！？ー]/.test(next)) continue;
    if (!pause && !(/[ぁ-ん」）]/.test(prev) && /[一-龠々ァ-ヴ「（]/.test(next))) continue;
    const head = value.slice(0, i).trimEnd(), a = ems(head), b = ems(value.slice(i));
    // The estimate must be good to one character here, so leave mostly Latin lines to the default wrapping.
    if ([...head].filter((ch) => ASCII.test(ch)).length / head.length > 0.35) continue;
    if (a > per || b > a + 0.4 || b < 2) continue;
    const slack = ASCII.test(next) ? 0.3 : 0.5, c = (pause ? 0 : total * 0.12) + (a - b) * 0.25;
    if (c < cost) { cost = c; best = closeEms(head) + slack; }
  }
  return best;
}

// A narrower box that keeps the line count: two lines break at a phrase, and a longer text fills a stranded last line.
function evenWidth(text, w, size) {
  const value = String(text ?? ""), per = perLine(w, size), total = ems(value), lines = Math.ceil(total / per);
  if (value.includes("\n") || lines < 2) return w;
  const phrase = lines === 2 ? breakWidth(value, per) : 0;
  if (phrase) return Math.min(w, (phrase * size) / 72);
  if (!stranded(value, w, size)) return w;
  return Math.min(w, (Math.min(per, total / (lines - 0.4)) * size) / (72 * 0.97));
}

// A two-line heading. Returns { size, w }; the size may drop a little (to min) to save a line or to break at a phrase.
function headingBreak(text, w, base, min) {
  const value = String(text ?? "");
  if (value.includes("\n") || ems(value) <= perLine(w, base)) return { size: base, w };
  for (let size = base; size >= min; size -= 1) {
    const per = perLine(w, size);
    if (ems(value) <= per) return { size, w };
    const phrase = breakWidth(value, per);
    if (phrase) return { size, w: Math.min(w, (phrase * size) / 72) };
  }
  return { size: base, w: evenWidth(value, w, base) };
}

const typeset = { LINE, ems, countLines, textHeight, largest, stranded, evenWidth, headingBreak };
if (typeof module !== "undefined" && module.exports) module.exports = typeset;
else window.slideTypeset = typeset;
})();
