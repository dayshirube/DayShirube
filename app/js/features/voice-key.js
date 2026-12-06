/* Bridge — どこでも M で音声入力
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// M（文字を入力していないとき）・Ctrl+M（入力中でも）で音声入力を始める／止める。
// チャットの画面では選んでいる会話の入力欄へ（chat.js の voiceToggle）、ほかの画面では上の検索欄（タスク・人・リンク）へ書き起こす。
// Chrome の音声認識（Web Speech API）。音声は Google の認識サーバーに送られる
// AI bot の画面では、bot の入力欄へ書き起こす
const SVOICE = { on: false, want: false, rec: null, base: "", inp: null };
const voiceInput = () => (route() === "bots" && $("#botInput")) || $("#search");
function voiceKey() {
  if (route() === "chat") { if (typeof voiceToggle === "function" && VOICE.ok) voiceToggle(); return; }
  searchVoiceToggle();
}
function searchVoicePaint() {
  const bot = SVOICE.on && SVOICE.inp?.id === "botInput";
  $$("[data-bot-mic]").forEach((b) => { b.classList.toggle("rec", bot); b.setAttribute("aria-pressed", bot); });
  const box = $(".search"), inp = $("#search"); if (!box || !inp) return;
  const on = SVOICE.on && SVOICE.inp === inp;
  box.classList.toggle("rec", on);
  inp.placeholder = on ? tr("聞いています…（M か Esc で止める）") : tr("タスク・人・リンクを検索");
}
function searchVoiceStop() { SVOICE.want = false; const r = SVOICE.rec; if (r) { try { r.stop(); } catch {} } }
function searchVoiceToggle() {
  if (SVOICE.on) { searchVoiceStop(); return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast(tr("このブラウザは音声入力に対応していません（Chrome か Edge で開いてください）"), "warn"); return; }
  const inp = voiceInput(); if (!inp) return;
  const search = inp.id === "search";
  const r = new SR(); r.lang = uiLocale(); r.continuous = true; r.interimResults = true;
  SVOICE.rec = r; SVOICE.want = true; SVOICE.inp = inp; SVOICE.base = search && inp.value ? inp.value.replace(/\s*$/, " ") : inp.value;
  const put = (v) => { if (!inp.isConnected) return; inp.value = v; inp.scrollTop = inp.scrollHeight; inp.dispatchEvent(new Event("input", { bubbles: true })); };
  r.onresult = (ev) => {
    let fin = "", mid = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) (ev.results[i].isFinal ? (fin += ev.results[i][0].transcript) : (mid += ev.results[i][0].transcript));
    if (fin) SVOICE.base += search ? fin.replace(/[。、．，]$/, "") : fin;
    put(SVOICE.base + mid);
  };
  r.onerror = (ev) => { if (/not-allowed|service-not-allowed|audio-capture/.test(ev.error)) { SVOICE.want = false; toast(tr("マイクが使えません（アドレスバー左のアイコンから許可）"), "err"); } };
  r.onend = () => { if (SVOICE.rec !== r) return; if (SVOICE.want) { try { r.start(); return; } catch {} } SVOICE.on = false; SVOICE.rec = null; searchVoicePaint(); };
  try { r.start(); SVOICE.on = true; inp.focus(); searchVoicePaint(); } catch (e) { toast(tr("音声入力を始められませんでした: {error}", { error: e.message }), "err"); }
}
// Ctrl+M: 入力中でも（チャットの画面は chat.js が受け持つ）。検索欄で M を書きたいときは普通に打てる
document.addEventListener("keydown", (e) => {
  if (route() === "chat" || !e.ctrlKey || e.altKey || e.metaKey || e.key.toLowerCase() !== "m") return;
  e.preventDefault(); searchVoiceToggle();
});
// 検索欄から出る（Esc・ほかを押す）と止める
document.addEventListener("focusout", (e) => { if (SVOICE.on && e.target?.id === "search") searchVoiceStop(); });
