/* Bridge — チャットの右パネルのターミナル
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 画面は xterm.js（app/vendor/xterm.*。初めて開くときに読み込む）。サーバーは tools/terminal.py（/api/terminal。この PC の画面からだけ）。 */
"use strict";

// 開いているターミナル（タブを切り替えても動き続ける。画面の部品はタブに戻ったときに付け直す）
const TERMS = new Map();
let termLoading = null;
function termLoad() {
  if (window.Terminal && window.FitAddon) return Promise.resolve();
  if (termLoading) return termLoading;
  const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/xterm.css"; document.head.appendChild(css);
  const js = (src) => new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = src; sc.onload = res; sc.onerror = () => rej(new Error(tr("ターミナルの部品を読み込めませんでした"))); document.head.appendChild(sc); });
  termLoading = js("vendor/xterm.js").then(() => js("vendor/xterm-addon-fit.js")).catch((e) => { termLoading = null; throw e; });
  return termLoading;
}
// 色は右の列の地と文字に合わせる（明暗どちらでも）
function termTheme() {
  const cs = getComputedStyle(drawer);
  const dark = (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
  const theme = { background: "rgba(0,0,0,0)", foreground: cs.color, cursor: cs.color, cursorAccent: dark ? "#1e1f22" : "#ffffff", selectionBackground: dark ? "#3a4a66" : "#c9dcf7" };
  if (!dark && D.bridge?.native_windows) {
    // PowerShell's default syntax colors assume a dark console.
    Object.assign(theme, {
      black: "#1f2328", red: "#a31515", green: "#116329", yellow: "#765600",
      blue: "#0451a5", magenta: "#7b1fa2", cyan: "#006d75", white: "#475467",
      brightBlack: "#5f6368", brightRed: "#b42318", brightGreen: "#067647", brightYellow: "#735b00",
      brightBlue: "#175cd3", brightMagenta: "#7021a8", brightCyan: "#0e6670", brightWhite: "#344054",
    });
  }
  return theme;
}
const termB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const termNote = (T, msg) => T.term.write(`\r\n\x1b[90m[${msg}]\x1b[0m\r\n`);

// サーバー（serve）が起動し直している間はつながらない。シェルは別のプロセス（tools/terminal.py の番人）にあるので、待ってつなぎ直す
async function termReq(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json", "X-Focus": "1" }, body: JSON.stringify(body) } : { cache: "no-store", headers: { "X-Focus": "1" } });
  if (r.status === 404) return { gone: true };
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}
const TERM_RETRY_MS = 120000;
const termWait = (ms) => new Promise((res) => setTimeout(res, ms));

function termMake(id, cwd) {
  const n = TERMS.size + 1;
  const box = document.createElement("div"); box.className = "chp-term-box";
  const term = new Terminal({ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Hiragino Kaku Gothic ProN", monospace', fontSize: 12.5, lineHeight: 1.15,
    cursorBlink: true, scrollback: 5000, allowProposedApi: false, allowTransparency: true, macOptionIsMeta: true, theme: termTheme() });
  const fit = new FitAddon.FitAddon(); term.loadAddon(fit);
  const T = { id, cwd, title: n > 1 ? `${tr("ターミナル")} ${n}` : tr("ターミナル"), term, fit, box, since: 0, alive: true, q: "", sending: false, opened: false };
  TERMS.set(id, T);
  term.onData((d) => termSend(T, d));
  term.onResize(({ cols, rows }) => { if (T.alive) termReq("/api/terminal", { action: "resize", id, cols, rows }).catch(() => {}); });
  // 全体のショートカット（Esc で右の列を閉じる・1 や c で画面を移るなど）に渡さない
  box.addEventListener("keydown", (e) => e.stopPropagation());
  new ResizeObserver(() => { if (box.isConnected && box.clientWidth) try { fit.fit(); } catch {} }).observe(box);
  return T;
}
async function termNew(cwd, from) {
  const current = chatPanelOpening();
  try {
    await termLoad();
    if (!current()) return;
    const j = await api("/api/terminal", { action: "open", cwd: cwd || D.root || "", cols: 80, rows: 24 });
    const T = termMake(j.id, j.cwd);
    if (current()) termShow(T.id, from);
    termPoll(T);
  } catch (e) { toast(e.message, "warn"); }
}
// ページを読み込み直したあと: 動いているシェルに付け直す（たまっている出力を最初から写す）
async function termAttach(id, cwd, from) {
  if (TERMS.has(id)) { termShow(id, from); return; }
  const current = chatPanelOpening();
  try {
    await termLoad();
    if (!current()) return;
    const T = termMake(id, cwd);
    termShow(id, from);
    termPoll(T);
  } catch (e) { toast(e.message, "warn"); }
}
// 新しいタブに「開いているターミナル」を出す（この画面でまだ開いていないものだけ）
async function termFillHome() {
  const box = drawer.querySelector(".chp-terms"); if (!box) return;
  let j; try { j = await api("/api/terminal", { action: "list" }); } catch { return; }
  const ts = (j.terms || []).filter((t) => !TERMS.has(t.id));
  if (!ts.length || !box.isConnected) return;
  box.innerHTML = `<div class="chp-h">${tr("開いているターミナル")}</div>` + ts.map((t) => `<button type="button" class="chat-pick-opt chat-doc-row" data-term-attach="${esc(t.id)}" data-cwd="${esc(t.cwd)}">${I.term}<span><b>${esc(chpBase(t.cwd))}</b><small>${esc(cwdShort(t.cwd))}</small></span><em>${tr("続きを開く")}</em></button>`).join("");
}
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-term-attach]"); if (!b) return;
  e.preventDefault(); termAttach(b.dataset.termAttach, b.dataset.cwd, b);
});
function termShow(id, from) {
  const T = TERMS.get(id);
  if (!T) { chpShow(chpShell("term", tr("ターミナル"), `<p class="sub chp-none">${tr("このターミナルは終了しています")}</p>`, `data-term="${esc(id)}"`), from); return; }
  chpShow(chpShell("term", T.title, `<div class="chp-term" data-term-host></div>`, `data-term="${esc(T.id)}" data-title="${esc(T.title)}" title="${esc(T.cwd)}"`), from);
  const host = drawer.querySelector("[data-term-host]"); if (!host) return;
  drawer.querySelector(".chp-view[data-chp=term] .chp-title")?.insertAdjacentHTML("afterend", `<span class="chp-term-cwd" title="${esc(T.cwd)}">${esc(cwdShort(T.cwd))}</span>`);
  host.appendChild(T.box);
  if (!T.opened) { T.term.open(T.box); T.opened = true; }
  T.term.options.theme = termTheme();
  requestAnimationFrame(() => { try { T.fit.fit(); } catch {} T.term.refresh(0, T.term.rows - 1); T.term.focus(); });
}
// 入力は順番どおりに1つずつ送る（続けて打った分はまとめる）。サーバーが起動し直している間は、待って送り直す
async function termSend(T, d) {
  if (!T.alive) return;
  T.q += d; if (T.sending) return;
  T.sending = true;
  let failed = 0;
  while (T.q && T.alive) {
    const data = T.q; T.q = "";
    try {
      const j = await termReq("/api/terminal", { action: "input", id: T.id, data });
      if (j.gone) break;
      failed = 0;
    } catch {
      T.q = data + T.q;
      if (!failed) failed = Date.now();
      if (Date.now() - failed > TERM_RETRY_MS) { T.q = ""; break; }
      await termWait(1000);
    }
  }
  T.sending = false;
}
// 出力を待ち受けて書く（番人は新しい出力が出るか、しばらくたつまで待ってから返す）
async function termPoll(T) {
  let failed = 0;
  while (T.alive && TERMS.has(T.id)) {
    let j;
    try { j = await termReq(`/api/terminal?id=${encodeURIComponent(T.id)}&since=${T.since}`); failed = 0; }
    catch {
      if (!failed) failed = Date.now();
      if (Date.now() - failed < TERM_RETRY_MS) { await termWait(1000); continue; }
      if (TERMS.has(T.id)) termNote(T, tr("DayShirube のサーバーにつながりません"));
      T.alive = false; break;
    }
    if (!TERMS.has(T.id)) break;
    if (j.gone) { T.alive = false; termNote(T, tr("このターミナルは終了しています")); break; }
    if (j.data) T.term.write(termB64(j.data));
    T.since = j.next;
    if (!j.alive) { T.alive = false; termNote(T, j.code ? tr("終了しました（終了コード {0}）", { 0: j.code }) : tr("終了しました")); }
  }
}
function termClose(id) {
  const T = TERMS.get(id); if (!T) return;
  TERMS.delete(id);
  if (T.alive) termReq("/api/terminal", { action: "close", id }).catch(() => {});
  T.alive = false;
  T.term.dispose();
}
