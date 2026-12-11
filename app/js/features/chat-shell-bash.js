/* Bridge — PowerShell → bash rules for chat code blocks (used by chat-shell.js).
 * Plain JS (no build). Covers the same simple commands as the bash → PowerShell side:
 * $env: variables, Set-Location, Remove/Copy/Move/New-Item, Get-Content, & 'path', if ($?) { … }, | Out-Null.
 * Anything else that looks like PowerShell (other cmdlets, pipelines, script blocks, $variables) returns null. */
"use strict";

const CSB_SAFE = /^[\w@%+=:,./~-]+$/;
// A word is a list of segments: { lit } or { v } (environment variable). Render it with bash quoting.
function csbWord(segs) {
  const lit = segs.every((s) => s.lit != null) ? segs.map((s) => s.lit).join("") : null;
  if (lit != null) return lit && CSB_SAFE.test(lit) ? lit : `'${lit.replace(/'/g, "'\\''")}'`;
  return `"${segs.map((s) => s.v ? "${" + s.v + "}" : s.lit.replace(/[\\"$`]/g, "\\$&")).join("")}"`;
}
const csbLit = (w) => w.segs.every((s) => s.lit != null) ? w.segs.map((s) => s.lit).join("") : null;

// `$…` at s[i]: returns [segment, length] or null
function csbVar(s, i) {
  const m = s.slice(i).match(/^\$(?:\{env:(\w+)\}|env:(\w+)|(HOME|PWD)\b)/i);
  if (m) return [{ v: m[1] || m[2] || m[3].toUpperCase() }, m[0].length];
  if (!/[\w{(:?]/.test(s[i + 1] || "")) return [{ lit: "$" }, 1];
  return null;
}

function csbLex(line) {
  const out = []; let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === " " || c === "\t") { i++; continue; }
    if (c === "#") { out.push({ comment: line.slice(i) }); break; }
    const two = line.slice(i, i + 2);
    if (two === "&&" || two === "||") { out.push({ op: two }); i += 2; continue; }
    if (c === ";" || c === "|") { out.push({ op: c }); i++; continue; }
    const r = line.slice(i).match(/^([2*]?)(>>?)(&1)?\s*/);
    if (r && (r[1] || c === ">")) {
      i += r[0].length;
      if (r[3]) { out.push({ redir: r[1] + r[2] + r[3] }); continue; }
      const t = line.slice(i).match(/^(\$null\b|[^\s;|&]+)/i); if (!t) return null;
      i += t[0].length;
      out.push({ redir: (r[1] === "*" ? "&" : r[1]) + r[2] + (/^\$null$/i.test(t[0]) ? "/dev/null" : t[0]) });
      continue;
    }
    if (c === "&" && /\s/.test(line[i + 1] || "")) { out.push({ call: true }); i++; continue; }
    if (/[&<>(){}@`]/.test(c)) return null;
    const segs = []; const push = (x) => { const l = segs[segs.length - 1]; if (x.lit != null && l?.lit != null) l.lit += x.lit; else segs.push(x); };
    let quoted = false;
    while (i < line.length && !/[\s;|&<>(){}]/.test(line[i])) {
      const ch = line[i];
      if (ch === "'") {
        let j = i + 1, s = "";
        for (;;) { if (j >= line.length) return null; if (line[j] === "'") { if (line[j + 1] === "'") { s += "'"; j += 2; continue; } break; } s += line[j++]; }
        push({ lit: s }); quoted = true; i = j + 1;
      } else if (ch === '"') {
        let j = i + 1;
        for (;;) {
          if (j >= line.length) return null;
          const d = line[j];
          if (d === '"') { if (line[j + 1] === '"') { push({ lit: '"' }); j += 2; continue; } break; }
          if (d === "`") { const n = line[j + 1]; if (!/["$`']/.test(n || "")) return null; push({ lit: n }); j += 2; continue; }
          if (d === "$") { const v = csbVar(line, j); if (!v) return null; push(v[0]); j += v[1]; continue; }
          push({ lit: d }); j++;
        }
        quoted = true; i = j + 1;
      } else if (ch === "$") { const v = csbVar(line, i); if (!v) return null; push(v[0]); i += v[1]; }
      else if (ch === "`" || ch === "@" && !segs.length) return null;
      else { push({ lit: ch }); i++; }
    }
    out.push({ segs, quoted });
  }
  return out;
}

const CSB_ITEM_PARAMS = ["recurse", "force", "path", "literalpath", "destination", "itemtype", "type", "name", "value"];
// Split cmdlet arguments into named parameters (lowercased) and positional words. Returns null on parameters we don't know.
function csbParams(words) {
  const named = {}, pos = [];
  for (let k = 0; k < words.length; k++) {
    const w = words[k], lit = !w.quoted && csbLit(w), m = lit && lit.match(/^-([A-Za-z]+)(?::(.*))?$/);
    if (!m) { pos.push(w); continue; }
    const name = CSB_ITEM_PARAMS.find((p) => p.startsWith(m[1].toLowerCase()) && m[1].length >= Math.min(p.length, 2));
    if (!name) return null;
    if (name === "recurse" || name === "force") named[name] = true;
    else if (m[2] != null) named[name] = { segs: [{ lit: m[2] }] };
    else { named[name] = words[++k]; if (!named[name]) return null; }
  }
  for (const p of ["path", "literalpath"]) if (named[p]) pos.unshift(named[p]);
  if (named.destination) pos.push(named.destination);
  return { named, pos };
}

function csbCommand(words) {
  if (!words.length) return "";
  const head = words[0];
  // $env:NAME = value / $env:NAME="value"
  if (head.segs[0]?.v && !head.quoted) {
    let name = head.segs[0].v, rest = head.segs.slice(1), more = words.slice(1);
    if (!rest.length && csbLit(more[0] || { segs: [] }) === "=") { rest = more[1]?.segs || []; more = more.slice(2); }
    else if (rest[0]?.lit?.startsWith("=")) rest = [{ lit: rest[0].lit.slice(1) }, ...rest.slice(1)].filter((s) => s.v || s.lit);
    else return null;
    if (more.length || head.segs[0].v === "HOME" || head.segs[0].v === "PWD") return null;
    return `export ${name}=${rest.length ? csbWord(rest) : "''"}`;
  }
  const name = (csbLit(head) || "").toLowerCase();
  const args = words.slice(1);
  const P = () => csbParams(args);
  const one = (f) => { const p = P(); return p && p.pos.length === 1 ? f(p) : null; };
  const list = (ws) => ws.map((w) => csbWord(w.segs)).join(" ");
  const alias = (names) => names.split(" ").includes(name);
  if (alias("cd sl chdir set-location")) { const p = P(); return p && p.pos.length <= 1 && !p.named.recurse ? "cd" + (p.pos.length ? " " + list(p.pos) : "") : null; }
  if (alias("ls dir gci get-childitem")) { const p = P(); return p && !p.named.recurse && p.pos.length <= 1 ? "ls" + (p.named.force ? " -a" : "") + (p.pos.length ? " " + list(p.pos) : "") : null; }
  if (alias("rm del erase ri rmdir rd remove-item")) {
    const p = P(); if (!p || !p.pos.length) return null;
    const envs = p.pos.map((w) => (csbLit(w) || "").match(/^env:(\w+)$/i));
    if (envs.every(Boolean)) return "unset " + envs.map((m) => m[1]).join(" ");
    const f = (p.named.recurse ? "r" : "") + (p.named.force ? "f" : "");
    return `rm ${f ? "-" + f + " " : ""}${list(p.pos)}`;
  }
  if (alias("cp copy cpi copy-item")) { const p = P(); return p && p.pos.length === 2 ? `cp ${p.named.recurse ? "-R " : ""}${p.named.force ? "-f " : ""}${list(p.pos)}` : null; }
  if (alias("mv move mi move-item")) { const p = P(); return p && p.pos.length === 2 && !p.named.recurse ? `mv ${p.named.force ? "-f " : ""}${list(p.pos)}` : null; }
  if (alias("mkdir md")) { const p = P(); return p && p.pos.length ? `mkdir -p ${list(p.pos)}` : null; }
  if (alias("ni new-item")) {
    const p = P(); const t = (p && csbLit(p.named.itemtype || p.named.type || { segs: [{ lit: "file" }] }) || "").toLowerCase();
    if (!p || p.pos.length !== 1 || p.named.name || p.named.value) return null;
    return t === "directory" ? `mkdir -p ${list(p.pos)}` : t === "file" ? `touch ${list(p.pos)}` : null;
  }
  if (alias("cat gc type get-content")) return one((p) => `cat ${list(p.pos)}`);
  if (alias("echo write write-output write-host")) { const p = P(); return p && !Object.keys(p.named).length ? `echo ${list(p.pos)}`.trim() : null; }
  if (alias("pwd gl get-location")) return args.length ? null : "pwd";
  if (alias("gcm get-command")) return one((p) => `command -v ${list(p.pos)}`);
  if (alias("ii invoke-item start saps start-process")) return one((p) => `open ${list(p.pos)}`);
  if (alias("cls clear clear-host")) return args.length ? null : "clear";
  if (alias("% ? foreach where select sort iwr irm iex sc sp gi gp gm measure tee out-file set-content add-content")) return null;
  if (/^[a-z]+-[a-z]+$/i.test(name) && /^[A-Z]/.test(csbLit(head))) return null;   // other cmdlets (Verb-Noun)
  const cmd = head.call || head.quoted ? csbWord(head.segs) : (csbLit(head) || csbWord(head.segs)).replace(/^(curl|wget)\.exe$/i, "$1");
  return cmd + (args.length ? " " + list(args) : "");
}

// Whole block → { ok: true, text } or { ok: false }
function cshToBash(src) {
  const lines = src.replace(/`\r?\n\s*/g, " ").split(/\r?\n/);
  const out = [];
  for (let line of lines) {
    if (!line.trim()) { out.push(""); continue; }
    // a; if ($?) { b }  →  a && b   (the form bash → PowerShell writes, and the usual 5.1 idiom)
    let opens = 0;
    line = line.replace(/;\s*if\s*\(\s*(-not\s+)?\$\?\s*\)\s*\{\s*/gi, (m, neg) => { opens++; return neg ? " || " : " && "; });
    if (opens) { const m = line.match(new RegExp(`(\\s*\\})${"{" + opens + "}"}\\s*$`)); if (!m) return { ok: false }; line = line.slice(0, -m[0].length); }
    const toks = csbLex(line); if (!toks) return { ok: false };
    const cmds = [[]], ops = []; let comment = "";
    for (const t of toks) {
      if (t.comment) comment = t.comment;
      else if (t.op) { ops.push(t.op); cmds.push([]); }
      else cmds[cmds.length - 1].push(t);
    }
    // a | Out-Null  →  a >/dev/null ; any other pipeline is not converted
    const parts = [], joins = [];
    for (let k = 0; k < cmds.length; k++) {
      const c = cmds[k];
      if (ops[k - 1] === "|") {
        const w = c.filter((t) => t.segs);
        if (w.length !== 1 || !/^out-null$/i.test(csbLit(w[0]) || "")) return { ok: false };
        parts[parts.length - 1] += " >/dev/null"; continue;
      }
      if (k) joins.push(ops[k - 1]);
      const call = c[0]?.call; const words = c.filter((t) => t.segs);
      if (call) { if (!words.length) return { ok: false }; words[0] = { ...words[0], call: true }; }
      const r = csbCommand(words); if (r === null) return { ok: false };
      const redir = c.filter((t) => t.redir).map((t) => t.redir);
      parts.push(r + (redir.length ? " " + redir.join(" ") : ""));
    }
    let text = parts[0] || "";
    joins.forEach((op, k) => { text += (op === ";" ? "; " : ` ${op} `) + parts[k + 1]; });
    out.push(line.match(/^\s*/)[0] + text + (comment ? (text ? " " : "") + comment : ""));
  }
  return { ok: true, text: out.join("\n").replace(/^\n+|\n+$/g, "") };
}
