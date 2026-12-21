/* Bridge — 読むためのコードビューア。資料ビューアから呼ぶ（保存はしない）。 */
"use strict";

const CODE_LANGUAGES = {
  js: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", jsx: "JSX", ts: "TypeScript", tsx: "TSX",
  py: "Python", java: "Java", kt: "Kotlin", go: "Go", rs: "Rust", rb: "Ruby", php: "PHP",
  c: "C", h: "C", cpp: "C++", hpp: "C++", cs: "C#", css: "CSS", scss: "SCSS", sql: "SQL",
  tf: "Terraform", hcl: "HCL", tftpl: "Terraform", tfvars: "Terraform", tfstate: "JSON",
  sh: "Shell", bash: "Shell", ps1: "PowerShell", bicep: "Bicep", yaml: "YAML", yml: "YAML",
  json: "JSON", toml: "TOML", xml: "XML", vue: "Vue", svelte: "Svelte",
};
const codeExtension = (path) => (path.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || "";
const codeIsPath = (path) => Object.hasOwn(CODE_LANGUAGES, codeExtension(path));
const codeLines = (text) => text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");

// ファイル内の文字列検索。正規表現として解釈せず、元の文字列の位置を返す。
function codeFind(lines, query, sensitive = false, limit = 5000) {
  if (!query) return { hits: [], capped: false };
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), sensitive ? "gu" : "giu");
  const hits = [];
  for (let line = 0; line < lines.length; line++) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(lines[line]))) {
      if (hits.length === limit) return { hits, capped: true };
      hits.push({ line, start: match.index, end: match.index + match[0].length });
    }
  }
  return { hits, capped: false };
}

function codeLineHtml(line, path) {
  const ext = codeExtension(path);
  const hashComments = ["py", "sh", "bash", "ps1", "yaml", "yml", "toml", "rb", "tf", "hcl", "tfvars", "tftpl"].includes(ext);
  const sql = ext === "sql";
  const comments = sql ? "--[^\\n]*|/\\*.*?\\*/" : hashComments ? "#[^\\n]*|//[^\\n]*|/\\*.*?\\*/" : "//[^\\n]*|/\\*.*?\\*/";
  const keywords = "abstract|async|await|as|assert|break|case|catch|class|const|continue|def|default|delete|do|elif|else|enum|except|export|extends|false|fi|final|finally|fn|for|foreach|from|func|function|if|implements|import|in|interface|let|local|module|new|None|null|package|param|pass|private|protected|provider|public|raise|resource|return|select|from|where|insert|into|update|set|join|on|order|by|group|having|limit|and|or|not|struct|super|switch|then|throw|throws|trait|true|try|type|typeof|use|using|var|variable|void|while|with|yield|output|terraform|locals|data|dynamic|for_each|count|depends_on|lifecycle|content|backend|required_providers|required_version";
  const pattern = new RegExp(`(${comments})|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\x60(?:\\\\.|[^\x60\\\\])*\x60)|(\\b\\d+(?:\\.\\d+)?\\b)|(\\b(?:${keywords})\\b)|(\\$\\{[^}]*\\}|\\$[A-Za-z_]\\w*)`, sql ? "gi" : "g");
  let html = "", last = 0;
  for (const match of line.matchAll(pattern)) {
    html += esc(line.slice(last, match.index));
    const kind = match[1] ? "c" : match[2] ? "s" : match[3] ? "n" : match[4] ? "k" : "v";
    html += `<span class="tk-${kind}">${esc(match[0])}</span>`;
    last = match.index + match[0].length;
  }
  return html + esc(line.slice(last));
}

function mountCodeViewer(host, text, path) {
  const lines = codeLines(text), language = CODE_LANGUAGES[codeExtension(path)] || tr("コード");
  const highlight = text.length <= 200000;
  host.innerHTML = `<div class="code-tools" role="group" aria-label="${tr("コードの閲覧")}">
    <strong>${esc(language)}</strong><span>${tr("{0}行 · 読むだけ", { 0: lines.length.toLocaleString() })}</span>
    <label class="code-search-label">${tr("検索")}<input type="search" data-code-find placeholder="${tr("ファイル内を検索")}" aria-label="${tr("ファイル内を検索")}"></label>
    <label class="code-case"><input type="checkbox" data-code-case>${tr("大文字小文字を区別")}</label>
    <button class="btn sm" data-code-prev aria-label="${tr("前の検索結果")}">${I.chevronUp}</button><button class="btn sm" data-code-next aria-label="${tr("次の検索結果")}">${I.chevronDown}</button>
    <output data-code-count aria-live="polite"></output>
    <label>${tr("行へ")}<input class="code-jump" type="number" min="1" max="${lines.length}" placeholder="1–${lines.length}" aria-label="${tr("移動する行番号")}"></label>
    <button class="btn sm" data-code-jump>${tr("移動")}</button>
    <button class="btn sm" data-code-wrap aria-pressed="false">${tr("折り返し")}</button>
    <button class="btn sm" data-code-copy disabled>${tr("選択行をコピー")}</button>
    <span class="code-help">${tr("行番号をクリックで選択、Shift＋クリックで範囲選択")}</span>
    ${highlight ? "" : `<span class="code-help">${tr("大きいファイルのため色分けを省略しています")}</span>`}
  </div><div class="code-reader" tabindex="0" aria-label="${tr("{0}のコード", { 0: esc(path.split("/").pop()) })}">${lines.map((line, i) => `<div class="code-row" data-code-line="${i + 1}"><button type="button" class="code-number" aria-label="${tr("{0}行目を選択", { 0: i + 1 })}" aria-pressed="false">${i + 1}</button><pre><code>${highlight ? codeLineHtml(line, path) : esc(line) || " "}</code></pre></div>`).join("")}</div>`;
  const reader = host.querySelector(".code-reader"), search = host.querySelector("[data-code-find]"), count = host.querySelector("[data-code-count]");
  const rows = [...reader.children];
  let results = { hits: [], capped: false }, current = -1, anchor = null, range = null, marked = [], searchTimer;
  const copy = host.querySelector("[data-code-copy]");
  const showRow = (i) => {
    if (!rows[i]) return;
    const row = rows[i].getBoundingClientRect(), box = reader.getBoundingClientRect();
    reader.scrollTop += row.top - box.top - (reader.clientHeight - Math.min(row.height, reader.clientHeight)) / 2;
  };
  function select(start, end = start) {
    range = [Math.min(start, end), Math.max(start, end)];
    rows.forEach((row, i) => { const selected = i >= range[0] && i <= range[1]; row.classList.toggle("selected", selected); row.firstElementChild.setAttribute("aria-pressed", String(selected)); });
    copy.disabled = false; copy.textContent = range[0] === range[1] ? tr("{0}行目をコピー", { 0: start + 1 }) : tr("{0}–{1}行をコピー", { 0: range[0] + 1, 1: range[1] + 1 });
  }
  function navigate(delta = 1) {
    if (!results.hits.length) return;
    current = (current + delta + results.hits.length) % results.hits.length;
    host.querySelector("mark.current")?.classList.remove("current");
    host.querySelector(`mark[data-code-hit="${current}"]`)?.classList.add("current");
    showRow(results.hits[current].line);
    count.textContent = tr("{0} / {1}{2}件", { 0: current + 1, 1: results.hits.length, 2: results.capped ? "+" : "" });
  }
  function find() {
    clearTimeout(searchTimer); searchTimer = null;
    for (const i of marked) rows[i].querySelector("code").innerHTML = highlight ? codeLineHtml(lines[i], path) : esc(lines[i]);
    results = codeFind(lines, search.value, host.querySelector("[data-code-case]").checked); current = -1;
    const byLine = new Map();
    results.hits.forEach((hit, i) => { if (!byLine.has(hit.line)) byLine.set(hit.line, []); byLine.get(hit.line).push({ ...hit, i }); });
    marked = [...byLine.keys()];
    for (const [line, hits] of byLine) {
      let html = "", last = 0;
      for (const hit of hits) { html += esc(lines[line].slice(last, hit.start)) + `<mark data-code-hit="${hit.i}">${esc(lines[line].slice(hit.start, hit.end))}</mark>`; last = hit.end; }
      rows[line].querySelector("code").innerHTML = html + esc(lines[line].slice(last));
    }
    count.textContent = search.value ? tr("0件") : "";
    host.querySelector("[data-code-prev]").disabled = host.querySelector("[data-code-next]").disabled = !results.hits.length;
    if (results.hits.length) navigate();
  }
  search.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(find, 120); });
  host.querySelector("[data-code-case]").addEventListener("change", find);
  search.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); if (searchTimer) { find(); searchTimer = null; } else navigate(e.shiftKey ? -1 : 1); } });
  host.addEventListener("click", (e) => {
    const target = e.target.closest("button"); if (!target) return;
    if (target.matches(".code-number")) { const i = +target.parentElement.dataset.codeLine - 1; if (!e.shiftKey || anchor === null) anchor = i; select(anchor, i); }
    if (target.matches("[data-code-prev]")) navigate(-1);
    if (target.matches("[data-code-next]")) navigate(1);
    if (target.matches("[data-code-wrap]")) { const on = reader.classList.toggle("wrap"); target.setAttribute("aria-pressed", String(on)); }
    if (target.matches("[data-code-jump]")) jump();
    if (target.matches("[data-code-copy]") && range) copyText(lines.slice(range[0], range[1] + 1).join("\n"), tr("選択した行をコピーしました"));
  });
  const jumpInput = host.querySelector(".code-jump");
  function jump() { const n = Number(jumpInput.value); if (!Number.isInteger(n) || n < 1 || n > lines.length) { jumpInput.reportValidity(); return; } anchor = n - 1; select(anchor); showRow(anchor); }
  jumpInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); jump(); } });
  host.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); e.stopPropagation(); search.focus(); search.select(); } });
  find();
}
