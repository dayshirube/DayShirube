/* Bridge — switch shell code blocks in chat between bash, PowerShell and cmd.
 * Plain JS (no build). Loaded after chat-preview.js, which calls cshMount for bash- and PowerShell-like blocks.
 * The PowerShell → bash rules are in chat-shell-bash.js, bash ⇄ cmd in chat-shell-cmd.js.
 * Simple commands are rewritten locally by rules (cd, env vars, &&, rm/cp/mv/mkdir, quoted paths).
 * Anything the rules cannot cover safely (pipes, loops, $(...), heredocs) is not guessed:
 * the block offers to ask the AI instead. The chosen shell is remembered for later blocks. */
"use strict";

const CSH_LANGS = new Set(["bash", "sh", "zsh", "shell"]);
const CSH_PS_LANGS = new Set(["powershell", "pwsh", "ps1", "ps"]);
const CSH_PREF = "chat-shell";
// The shell to show. Unset: each block stays in the shell it was written in.
const cshPref = () => { try { return localStorage.getItem(CSH_PREF) || ""; } catch { return ""; } };

// Split a line into tokens and operators, keeping each token's raw quoting. Returns null on syntax we do not handle.
function cshLex(line) {
  const out = []; let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === " " || c === "\t") { i++; continue; }
    if (c === "#") { out.push({ op: "#", text: line.slice(i) }); break; }
    const two = line.slice(i, i + 2);
    if (two === "&&" || two === "||") { out.push({ op: two }); i += 2; continue; }
    if (two === "<<" || two === "$(" || two === "2>" || two === "&>") { if (two === "2>") { const m = line.slice(i).match(/^2>(&1|\/dev\/null|>?\S+)/); if (m) { out.push({ redir: m[0] }); i += m[0].length; continue; } } return null; }
    if (c === ";" || c === "|" || c === "&" || c === "<" || c === "`" || c === "(" || c === ")") { if (c === ";") { out.push({ op: ";" }); i++; continue; } return null; }
    if (c === ">") { const m = line.slice(i).match(/^>>?\s*(\S+)/); if (!m) return null; out.push({ redir: m[0].replace(/\s+/, " ") }); i += m[0].length; continue; }
    // a word: mix of bare, '...' and "..." parts
    const parts = [];
    while (i < line.length && !/[\s;|&<>()`]/.test(line[i])) {
      if (line[i] === "'") { const j = line.indexOf("'", i + 1); if (j < 0) return null; parts.push({ q: "'", s: line.slice(i + 1, j) }); i = j + 1; }
      else if (line[i] === '"') {
        let j = i + 1, s = "";
        while (j < line.length && line[j] !== '"') { if (line[j] === "\\" && j + 1 < line.length) { s += line[j] + line[j + 1]; j += 2; } else s += line[j++]; }
        if (j >= line.length) return null;
        if (s.includes("$(") || s.includes("`")) return null;
        parts.push({ q: '"', s }); i = j + 1;
      } else {
        let j = i, s = "";
        while (j < line.length && !/[\s;|&<>()`'"]/.test(line[j])) { if (line[j] === "\\") return null; s += line[j++]; }
        parts.push({ q: "", s }); i = j;
      }
    }
    out.push({ word: parts });
  }
  return out;
}

const cshVars = (s) => s.replace(/\$\{(\w+)\}|\$([A-Za-z_]\w*)/g, (m, a, b) => { const n = a || b; return /^(HOME|PWD)$/.test(n) ? "$" + n : "$env:" + n; });
const cshPlain = (w) => w.word.every((p) => p.q !== '"' && !p.s.includes("$")) ? w.word.map((p) => p.s).join("") : null;
// One bash word → one PowerShell argument
function cshWord(w) {
  const raw = w.word.map((p) => p.s).join("");
  const hasVar = w.word.some((p) => p.q !== "'" && /\$/.test(p.s));
  if (!hasVar) {
    if (w.word.length === 1 && w.word[0].q === "'") return `'${raw}'`;
    if (!w.word.some((p) => p.q) && !/[@{}(),'"$`#;]/.test(raw)) return raw;
    return `'${raw.replace(/'/g, "''")}'`;
  }
  const body = w.word.map((p) => p.q === "'" ? p.s.replace(/[`"$]/g, "`$&") : cshVars(p.q === '"' ? p.s.replace(/\\(["$\\`])/g, (m, c) => c === "\\" ? "\\" : "`" + c) : p.s.replace(/"/g, '`"'))).join("");
  return `"${body}"`;
}

// One simple command (list of words) → PowerShell text, or null
function cshCommand(ws) {
  if (!ws.length) return "";
  const head = ws[0], name = cshPlain(head);
  // export NAME=value / NAME=value (alone)
  const assign = (w) => { const m = w.word[0]?.q === "" && w.word[0].s.match(/^([A-Za-z_]\w*)=(.*)$/); if (!m) return null; const rest = { word: [{ q: "", s: m[2] }, ...w.word.slice(1)].filter((p) => p.s !== "" || p.q) }; const v = rest.word.length ? cshWord(rest) : "''"; return `$env:${m[1]} = ${/^['"]/.test(v) ? v : `'${v}'`}`; };
  if (name === "export") { const r = ws.slice(1).map(assign); return r.length && r.every(Boolean) ? r.join("; ") : null; }
  if (assign(head)) return ws.length === 1 ? assign(head) : null;   // NAME=v cmd … sets the var only for cmd in bash; no safe 1:1 form
  if (name === "unset") return ws.length > 1 ? ws.slice(1).map((w) => `Remove-Item Env:${cshPlain(w)}`).join("; ") : null;
  const args = ws.slice(1);
  const flags = new Set(), rest = [];
  for (const a of args) { const p = cshPlain(a); if (p && /^-[a-zA-Z]+$/.test(p)) [...p.slice(1)].forEach((f) => flags.add(f)); else rest.push(a); }
  const onlyFlags = (ok) => [...flags].every((f) => ok.includes(f));
  const list = rest.map(cshWord).join(" ");
  const map = {
    rm: () => onlyFlags("rfv") && rest.length ? `Remove-Item ${flags.has("r") ? "-Recurse " : ""}${flags.has("f") ? "-Force " : ""}${list}` : null,
    cp: () => onlyFlags("rRfvp") && rest.length === 2 ? `Copy-Item ${flags.has("r") || flags.has("R") ? "-Recurse " : ""}${flags.has("f") ? "-Force " : ""}${list}` : null,
    mv: () => onlyFlags("fv") && rest.length === 2 ? `Move-Item ${flags.has("f") ? "-Force " : ""}${list}` : null,
    mkdir: () => onlyFlags("p") && rest.length ? rest.map((w) => `New-Item -ItemType Directory -Force ${cshWord(w)} | Out-Null`).join("; ") : null,
    touch: () => !flags.size && rest.length ? rest.map((w) => `New-Item -ItemType File -Force ${cshWord(w)} | Out-Null`).join("; ") : null,
    ls: () => onlyFlags("laAh1") ? `Get-ChildItem${flags.has("a") || flags.has("A") ? " -Force" : ""}${list ? " " + list : ""}` : null,
    cat: () => !flags.size && rest.length ? `Get-Content ${list}` : null,
    pwd: () => !args.length ? "Get-Location" : null,
    which: () => !flags.size && rest.length === 1 ? `Get-Command ${list}` : null,
    open: () => !flags.size && rest.length === 1 ? `Invoke-Item ${list}` : null,
    clear: () => !args.length ? "Clear-Host" : null,
    echo: () => !flags.size ? `Write-Output ${list}` : null,
    cd: () => !flags.size && rest.length <= 1 ? `Set-Location ${rest.length ? list : "~"}` : null,
    curl: () => `curl.exe ${args.map(cshWord).join(" ")}`.trim(),
  };
  if (name && map[name]) return map[name]();
  if (name && /^(sudo|source|\.|eval|exec|chmod|chown|ln|grep|sed|awk|xargs|find|head|tail|wc|sort|cut|tr|if|then|else|elif|fi|for|while|until|do|done|case|esac|function|set|alias|read|test|\[|\[\[)$/.test(name)) return null;
  const cmd = cshWord(head), a = args.map(cshWord).join(" ");
  return (/^['"]/.test(cmd) ? "& " + cmd : cmd) + (a ? " " + a : "");
}

// Whole block → { ok: true, text } or { ok: false }
function cshToPowerShell(src) {
  const lines = src.replace(/\\\r?\n\s*/g, " ").split(/\r?\n/);   // bash line continuations become one line
  const out = [];
  for (const line of lines) {
    if (!line.trim()) { out.push(""); continue; }
    if (/^\s*#!/.test(line)) continue;
    const toks = cshLex(line); if (!toks) return { ok: false };
    // split into commands joined by ; && ||
    const cmds = [[]], ops = []; let comment = "";
    for (const t of toks) {
      if (t.op === "#") comment = t.text;
      else if (t.op) { ops.push(t.op); cmds.push([]); }
      else cmds[cmds.length - 1].push(t);
    }
    const ps = [];
    for (const c of cmds) {
      const words = c.filter((t) => t.word), redir = c.filter((t) => t.redir).map((t) => t.redir.replace(/\/dev\/null$/, "$null").replace(/^&>/, "*>"));
      const r = cshCommand(words); if (r === null) return { ok: false };
      ps.push(r + (redir.length ? " " + redir.join(" ") : ""));
    }
    // a && b → a; if ($?) { b }   (Windows PowerShell 5.1 has no &&)
    let text = ps[ps.length - 1];
    for (let k = ops.length - 1; k >= 0; k--) {
      const op = ops[k], left = ps[k];
      if (!left) return { ok: false };
      text = op === ";" ? `${left}; ${text}` : `${left}; if (${op === "&&" ? "$?" : "-not $?"}) { ${text} }`;
    }
    const indent = line.match(/^\s*/)[0];
    out.push(indent + (text || "") + (comment ? (text ? " " : "") + comment : ""));
  }
  return { ok: true, text: out.join("\n").replace(/^\n+|\n+$/g, "") };
}

// Called from cpvEnhance for shell blocks: builds the bar (bash | PowerShell | cmd, copy) above pre.
// fam = the shell the block was written in. The other shells are converted through bash
// (PowerShell ⇄ cmd = PowerShell → bash → cmd), so each rule set only has to know bash.
const CSH_CMD_LANGS = new Set(["cmd", "bat", "batch"]);
const CSH_WINDOWS = /win/i.test(navigator.userAgentData?.platform || navigator.platform || "");
const CSH_NAMES = { sh: "bash", ps: "PowerShell", cmd: "cmd" };
const cshFam = (lang) => CSH_LANGS.has(lang) ? "sh" : CSH_PS_LANGS.has(lang) ? "ps" : CSH_CMD_LANGS.has(lang) ? "cmd" : "";
const cshIs = (lang) => !!cshFam(lang);
function cshConvert(fam, src) {
  const has = (f) => typeof f === "function";
  const toSh = fam === "sh" ? { ok: true, text: src } : fam === "ps" ? (has(window.cshToBash) ? cshToBash(src) : { ok: false }) : (has(window.cmdToBash) ? cmdToBash(src) : { ok: false });
  const from = (f) => toSh.ok && has(f) ? f(toSh.text) : { ok: false };
  const alts = { sh: toSh, ps: fam === "ps" ? { ok: true, text: src } : from(window.cshToPowerShell), cmd: fam === "cmd" ? { ok: true, text: src } : from(window.cshToCmd) };
  return Object.fromEntries(Object.entries(alts).filter(([k, v]) => k !== fam && v.ok).map(([k, v]) => [k, v.text]));
}
function cshMount(wrap, pre, lang, src) {
  const fam = cshFam(lang);
  wrap.classList.add("csh");
  // On a Mac or Linux a bash block needs no PowerShell/cmd switch; it still shows when converting would help.
  if (fam === "sh" && !CSH_WINDOWS) wrap.classList.add("csh-native");
  Object.assign(wrap.dataset, { cshSrc: src, cshLang: lang, cshFam: fam, cshAlt: JSON.stringify(cshConvert(fam, src)) });
  const seg = Object.entries(CSH_NAMES).map(([k, n]) => `<button type="button" data-csh="${k}">${esc(k === fam && k !== "ps" ? lang : n)}</button>`).join("");
  pre.insertAdjacentHTML("beforebegin", `<div class="cpv-bar solo csh-bar"><span class="cpv-lang csh-lang">${esc(lang || "bash")}</span><div class="seg cpv-seg csh-seg" role="group" aria-label="${tr("シェル")}">${seg}</div><span class="csh-note" hidden></span><span class="memo-spacer"></span><button type="button" class="cpv-btn" data-csh-ai hidden title="${tr("入力欄に頼む文を入れます")}">${tr("AI に書き直してもらう")}</button><button type="button" class="cpv-btn cpv-copy" data-copy="${esc(src)}" data-copy-msg="${tr("コードをコピーしました")}" aria-label="${tr("コードをコピー")}" data-tip="${tr("コードをコピー")}">${I.copy}</button></div>`);
  cshApply(wrap, wrap.classList.contains("csh-native") ? "" : cshPref());
}
// Show the block in the wanted shell: the original, the converted text, or the original with "can't convert"
function cshApply(wrap, want) {
  const { cshFam: fam, cshSrc: src } = wrap.dataset;
  const alt = JSON.parse(wrap.dataset.cshAlt || "{}")[want || fam];
  want = want || fam;
  const converted = want !== fam && alt != null, failed = want !== fam && alt == null;
  const shown = converted ? want : fam, text = converted ? alt : src;
  const code = wrap.querySelector("pre code"), copy = wrap.querySelector(".csh-bar [data-copy]"), note = wrap.querySelector(".csh-note"), ai = wrap.querySelector("[data-csh-ai]");
  code.textContent = text; copy.dataset.copy = text;
  wrap.dataset.cshWant = want;
  wrap.querySelectorAll("[data-csh]").forEach((b) => b.classList.toggle("on", b.dataset.csh === shown));
  note.hidden = !(converted || failed);
  note.textContent = failed ? tr("自動では変換できません") : tr("自動変換（実行前に確認）");
  note.classList.toggle("warn", failed);
  ai.hidden = !failed;
}
async function cshAskAi(wrap) {
  const pane = wrap.closest(".chat-main[data-pane]"); if (!pane) return;
  const i = +pane.dataset.pane; chatActivate(i);
  const ta = chatTa(i); if (!ta) return;
  const want = wrap.dataset.cshWant, ask = tr("次のコマンドを {0} で書き直して", { 0: want === "cmd" ? tr("コマンドプロンプト（cmd）") : CSH_NAMES[want] });
  const text = ask + "\n\n```" + wrap.dataset.cshLang + "\n" + wrap.dataset.cshSrc + "\n```";
  if (ta.value.trim() && !(await askOk(tr("入力欄の文を置き換えますか？")))) return;
  ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); ta.focus();
  toast(tr("入力欄に入れました。確かめて送ってください"));
}
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const b = e.target.closest(".csh [data-csh]");
  if (b) {
    try { localStorage.setItem(CSH_PREF, b.dataset.csh); } catch {}
    // apply to every shell block on screen so the choice feels global
    document.querySelectorAll(".chat-md .csh").forEach((w) => cshApply(w, b.dataset.csh));
    return;
  }
  const ai = e.target.closest(".csh [data-csh-ai]"); if (ai) cshAskAi(ai.closest(".csh"));
});

if (typeof UI_MESSAGES_EN === "object") Object.assign(UI_MESSAGES_EN, {
  "シェル": "Shell",
  "自動では変換できません": "Can't convert automatically",
  "自動変換（実行前に確認）": "Auto-converted (check before running)",
  "AI に書き直してもらう": "Ask AI to rewrite",
  "入力欄に頼む文を入れます": "Puts a request in the message box",
  "次のコマンドを {0} で書き直して": "Rewrite this command for {0}",
  "コマンドプロンプト（cmd）": "Command Prompt (cmd)",
});
