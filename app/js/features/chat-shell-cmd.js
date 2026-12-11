/* Bridge — Command Prompt (cmd) rules for chat code blocks (used by chat-shell.js).
 * Plain JS (no build). Only bash ⇄ cmd is written here; PowerShell ⇄ cmd goes through bash.
 * Covers the same simple commands as the other sides: cd, variables, && || &, rm/cp/mv/mkdir/touch,
 * dir/type/where/start, quoted paths, >nul. Anything else (for, if, goto, call, ^ escapes, pipes) returns { ok: false }. */
"use strict";

// ---- bash → cmd ----
const CMD_VARS_OUT = { HOME: "USERPROFILE", PWD: "CD" };
// One bash word (cshLex parts) → one cmd argument, or null
function cmdWord(w) {
  let body = "", quote = false;
  for (const p of w.word) {
    let s = p.s;
    if (p.q === '"') s = s.replace(/\\(["$\\`])/g, "$1");
    if (s.includes("%") || s.includes('"')) return null;
    if (p.q === "'") { body += s; quote = true; continue; }
    if (p.q === '"') quote = true;
    if (p.q === "" && /^~(\/|$)/.test(s) && !body) s = "%USERPROFILE%" + s.slice(1).replace(/\//g, "\\");
    body += s.replace(/\$\{(\w+)\}|\$([A-Za-z_]\w*)/g, (m, a, b) => `%${CMD_VARS_OUT[a || b] || a || b}%`);
  }
  if (/[\s&|<>^()]/.test(body) || quote && !/^[\w%.:\\/-]+$/.test(body)) quote = true;
  return quote ? `"${body}"` : body;
}
function cmdCommand(ws) {
  if (!ws.length) return "";
  const name = cshPlain(ws[0]), args = ws.slice(1);
  const assign = (w) => { const m = w.word[0]?.q === "" && w.word[0].s.match(/^([A-Za-z_]\w*)=(.*)$/); if (!m) return null; const v = cmdWord({ word: [{ q: "", s: m[2] }, ...w.word.slice(1)] }); return v === null ? null : `set "${m[1]}=${v.replace(/^"|"$/g, "")}"`; };
  if (name === "export") { const r = args.map(assign); return r.length && r.every(Boolean) ? r.join(" & ") : null; }
  if (assign(ws[0])) return ws.length === 1 ? assign(ws[0]) : null;
  if (name === "unset") return args.length ? args.map((w) => `set "${cshPlain(w)}="`).join(" & ") : null;
  const flags = new Set(), rest = [];
  for (const a of args) { const p = cshPlain(a); if (p && /^-[a-zA-Z]+$/.test(p)) [...p.slice(1)].forEach((f) => flags.add(f)); else rest.push(a); }
  const only = (ok) => [...flags].every((f) => ok.includes(f));
  // cmd's own commands read "/x" as a switch, so paths given to them use backslashes (URLs stay as they are)
  const words = rest.map((w) => { const v = cmdWord(w); return v && !/^"?\w+:\/\//.test(v) ? v.replace(/\//g, "\\") : v; }); if (words.includes(null)) return null;
  const list = words.join(" "), all = args.map(cmdWord);
  const map = {
    cd: () => !flags.size && rest.length <= 1 ? `cd /d ${rest.length ? list : "%USERPROFILE%"}` : null,
    rm: () => only("rfv") && rest.length ? (flags.has("r") ? `rmdir /s /q ${list}` : `del ${flags.has("f") ? "/f /q " : ""}${list}`) : null,
    cp: () => only("rRfvp") && rest.length === 2 ? (flags.has("r") || flags.has("R") ? `xcopy /e /i /y ${list}` : `copy ${flags.has("f") ? "/y " : ""}${list}`) : null,
    mv: () => only("fv") && rest.length === 2 ? `move ${flags.has("f") ? "/y " : ""}${list}` : null,
    mkdir: () => only("p") && rest.length ? words.map((w) => flags.has("p") ? `if not exist ${w} mkdir ${w}` : `mkdir ${w}`).join(" & ") : null,
    touch: () => !flags.size && rest.length ? words.map((w) => `type nul >> ${w}`).join(" & ") : null,
    ls: () => only("laAh1") && rest.length <= 1 ? `dir${flags.has("a") || flags.has("A") ? " /a" : ""}${list ? " " + list : ""}` : null,
    cat: () => !flags.size && rest.length ? `type ${list}` : null,
    pwd: () => !args.length ? "cd" : null,
    which: () => !flags.size && rest.length === 1 ? `where ${list}` : null,
    open: () => !flags.size && rest.length === 1 ? `start "" ${list}` : null,
    clear: () => !args.length ? "cls" : null,
    // cmd prints quotes as-is, so echo gets the bare text (and refuses characters cmd would act on)
    echo: () => { if (flags.size) return null; const t = rest.map((w) => cmdWord(w)?.replace(/^"|"$/g, "")); return t.includes(null) || t.some((x) => /[&|<>^"]/.test(x)) ? null : ("echo " + t.join(" ")).trim(); },
  };
  if (name && map[name]) return map[name]();
  if (name && /^(sudo|source|\.|eval|exec|chmod|chown|ln|grep|sed|awk|xargs|find|head|tail|wc|sort|cut|tr|if|then|else|elif|fi|for|while|until|do|done|case|esac|function|set|alias|read|test|\[|\[\[)$/.test(name)) return null;
  if (all.includes(null)) return null;
  const head = cmdWord(ws[0]); if (head === null) return null;
  return head + (all.length ? " " + all.join(" ") : "");
}
function cshToCmd(src) {
  const lines = src.replace(/\\\r?\n\s*/g, " ").split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    if (!line.trim()) { out.push(""); continue; }
    if (/^\s*#!/.test(line)) continue;
    const toks = cshLex(line); if (!toks) return { ok: false };
    const cmds = [[]], ops = []; let comment = "";
    for (const t of toks) {
      if (t.op === "#") comment = t.text.replace(/^#\s?/, "");
      else if (t.op) { ops.push(t.op); cmds.push([]); }
      else cmds[cmds.length - 1].push(t);
    }
    const parts = [];
    for (const c of cmds) {
      const redir = c.filter((t) => t.redir).map((t) => t.redir.replace(/\/dev\/null$/, "nul").replace(/^&>\s*(.+)$/, ">$1 2>&1"));
      const r = cmdCommand(c.filter((t) => t.word)); if (r === null) return { ok: false };
      parts.push(r + (redir.length ? " " + redir.join(" ") : ""));
    }
    let text = parts[0];
    ops.forEach((op, k) => { if (!parts[k + 1] && op !== ";") text = null; else if (text != null && parts[k + 1]) text += ` ${op === ";" ? "&" : op} ${parts[k + 1]}`; });
    if (text == null) return { ok: false };
    const rem = comment ? "rem " + comment : "";
    out.push(line.match(/^\s*/)[0] + (text && rem ? `${text} & ${rem}` : text || rem));
  }
  return { ok: true, text: out.join("\n").replace(/^\n+|\n+$/g, "") };
}

// ---- cmd → bash ----
const CMD_VARS_IN = { USERPROFILE: "HOME", CD: "PWD" };
// Split a cmd line into words (segments as in chat-shell-bash.js), operators and redirects
function cmdLex(line) {
  const out = []; let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === " " || c === "\t") { i++; continue; }
    const two = line.slice(i, i + 2);
    if (two === "&&" || two === "||") { out.push({ op: two }); i += 2; continue; }
    if (c === "&") { out.push({ op: ";" }); i++; continue; }
    const r = line.slice(i).match(/^(2?)(>>?)(&1)?\s*/);
    if (r && (r[1] || c === ">")) {
      i += r[0].length;
      if (r[3]) { out.push({ redir: r[1] + r[2] + r[3] }); continue; }
      const t = line.slice(i).match(/^("[^"]*"|[^\s&|<>]+)/); if (!t) return null;
      i += t[0].length;
      out.push({ redir: r[1] + r[2] + (/^nul$/i.test(t[0]) ? "/dev/null" : t[0]) });
      continue;
    }
    if (/[|<^()!]/.test(c)) return null;
    const segs = []; const push = (x) => { const l = segs[segs.length - 1]; if (x.lit != null && l?.lit != null) l.lit += x.lit; else segs.push(x); };
    let quoted = false;
    while (i < line.length && !/[\s&|<>]/.test(line[i])) {
      const ch = line[i];
      if (ch === '"') { quoted = true; i++; while (i < line.length && line[i] !== '"') { if (line[i] === "%") { const v = cmdVar(line, i); if (!v) return null; push(v[0]); i += v[1]; } else push({ lit: line[i++] }); } if (i >= line.length) return null; i++; }
      else if (ch === "%") { const v = cmdVar(line, i); if (!v) return null; push(v[0]); i += v[1]; }
      else if (/[\^()!]/.test(ch)) return null;
      else push({ lit: ch }), i++;
    }
    out.push({ segs, quoted });
  }
  return out;
}
function cmdVar(s, i) {
  const m = s.slice(i).match(/^%([A-Za-z_]\w*)%/); if (!m) return null;
  const n = m[1].toUpperCase();
  return [{ v: CMD_VARS_IN[n] || m[1] }, m[0].length];
}
const cmdSw = (w) => { const l = !w.quoted && csbLit(w); return l && /^\/[A-Za-z?]$/.test(l) ? l.slice(1).toLowerCase() : null; };
function cmdToBashCommand(words, raw) {
  if (!words.length) return "";
  const name = (csbLit(words[0]) || "").toLowerCase().replace(/\.(exe|com)$/, "");
  const sw = new Set(), pos = [];
  for (const w of words.slice(1)) { const s = cmdSw(w); if (s) sw.add(s); else pos.push(w); }
  const only = (ok) => [...sw].every((s) => ok.includes(s));
  const list = pos.map((w) => csbWord(w.segs)).join(" ");
  const nameIs = (s) => s.split(" ").includes(name);
  if (nameIs("cd chdir")) { if (!only("d")) return null; return pos.length === 0 ? "pwd" : pos.length === 1 ? `cd ${list}` : null; }
  if (nameIs("set")) {
    const m = raw.match(/^\s*set\s+"?([A-Za-z_]\w*)=([^"]*)"?\s*$/i); if (!m) return null;
    if (!m[2]) return `unset ${m[1]}`;
    const t = cmdLex(m[2].includes(" ") ? `"${m[2]}"` : m[2]); if (!t || t.length !== 1 || !t[0].segs) return null;
    return `export ${m[1]}=${csbWord(t[0].segs)}`;
  }
  if (nameIs("dir")) return only("ab") && pos.length <= 1 ? `ls${sw.has("a") ? " -a" : ""}${sw.has("b") ? " -1" : ""}${list ? " " + list : ""}` : null;
  if (nameIs("type")) return !sw.size && pos.length ? `cat ${list}` : null;
  if (nameIs("copy")) return only("y") && pos.length === 2 ? `cp ${sw.has("y") ? "-f " : ""}${list}` : null;
  if (nameIs("xcopy")) return only("eiys") && sw.has("e") && pos.length === 2 ? `cp -R ${list}` : null;
  if (nameIs("move")) return only("y") && pos.length === 2 ? `mv ${sw.has("y") ? "-f " : ""}${list}` : null;
  if (nameIs("del erase")) return only("fq") && pos.length ? `rm ${sw.has("f") || sw.has("q") ? "-f " : ""}${list}` : null;
  if (nameIs("rmdir rd")) return only("sq") && pos.length ? (sw.has("s") ? `rm -rf ${list}` : `rmdir ${list}`) : null;
  if (nameIs("mkdir md")) return !sw.size && pos.length ? `mkdir -p ${list}` : null;
  if (nameIs("where")) return !sw.size && pos.length === 1 ? `command -v ${list}` : null;
  if (nameIs("start")) { const p = pos[0] && csbLit(pos[0]) === "" && pos[0].quoted ? pos.slice(1) : pos; return !sw.size && p.length === 1 ? `open ${csbWord(p[0].segs)}` : null; }
  if (nameIs("cls")) return words.length === 1 ? "clear" : null;
  if (nameIs("echo")) {
    const t = raw.replace(/^\s*echo(\.|\s+)?/i, "").replace(/\s+$/, ""); if (/["$`\\]/.test(t)) return null;
    const segs = []; let i = 0;
    while (i < t.length) { if (t[i] === "%") { const v = cmdVar(t, i); if (!v) return null; segs.push(v[0]); i += v[1]; } else { const l = segs[segs.length - 1]; if (l?.lit != null) l.lit += t[i]; else segs.push({ lit: t[i] }); i++; } }
    return segs.length ? `echo ${csbWord(segs)}` : "echo";
  }
  if (nameIs("for if goto call setlocal endlocal shift exit pause choice @echo title color")) return null;
  const head = words[0].quoted ? csbWord(words[0].segs) : csbWord(words[0].segs).replace(/^(curl|wget)\.exe$/i, "$1");
  return head + (words.length > 1 ? " " + words.slice(1).map((w) => csbWord(w.segs)).join(" ") : "");
}
function cmdToBash(src) {
  const out = [];
  for (const line of src.split(/\r?\n/)) {
    if (!line.trim()) { out.push(""); continue; }
    const indent = line.match(/^\s*/)[0];
    const rem = line.match(/^\s*(?:rem(?:\s+(.*))?|::\s?(.*))$/i);
    if (rem) { out.push(indent + "# " + (rem[1] || rem[2] || "")); continue; }
    // split on operators outside quotes, so `set` and `echo` can read their raw text
    const pieces = [], ops = []; let cur = "", q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') q = !q;
      if (!q && (line.startsWith("&&", i) || line.startsWith("||", i))) { pieces.push(cur); ops.push(line.slice(i, i + 2)); cur = ""; i++; continue; }
      if (!q && c === "&" && line[i - 1] !== ">" && line[i + 1] !== "1") { pieces.push(cur); ops.push(";"); cur = ""; continue; }
      cur += c;
    }
    pieces.push(cur);
    const parts = [];
    for (const raw of pieces) {
      const r0 = raw.match(/^\s*(?:rem\b|::)(.*)$/i); if (r0) { parts.push("#" + r0[1]); continue; }
      // if not exist X mkdir X  →  mkdir -p X ;  type nul >> X  →  touch X
      const ine = raw.match(/^\s*if\s+not\s+exist\s+("[^"]*"|\S+)\s+(?:mkdir|md)\s+\1\s*$/i), tn = raw.match(/^\s*type\s+nul\s*>>?\s*("[^"]*"|\S+)\s*$/i);
      if (ine || tn) { const t = cmdLex((ine || tn)[1]); if (!t?.[0]?.segs) return { ok: false }; parts.push((ine ? "mkdir -p " : "touch ") + csbWord(t[0].segs)); continue; }
      const isEcho = /^\s*echo(\.|\s|$)/i.test(raw);
      const toks = isEcho ? [{ segs: [{ lit: "echo" }] }] : cmdLex(raw); if (!toks) return { ok: false };
      if (toks.some((t) => t.op)) return { ok: false };
      const r = cmdToBashCommand(toks.filter((t) => t.segs), raw); if (r === null) return { ok: false };
      const redir = toks.filter((t) => t.redir).map((t) => t.redir);
      parts.push(r + (redir.length ? " " + redir.join(" ") : ""));
    }
    let text = parts[0];
    ops.forEach((op, k) => { text += parts[k + 1].startsWith("#") ? " " + parts[k + 1] : (op === ";" ? "; " : ` ${op} `) + parts[k + 1]; });
    out.push(indent + text.trim());
  }
  return { ok: true, text: out.join("\n").replace(/^\n+|\n+$/g, "") };
}
