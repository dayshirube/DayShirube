/* Bridge — 前回の値をすぐ出す（取り直しは裏で）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// 取るのに時間がかかる画面（PC の状態・チャットの一覧・AI エージェントの集計）は、前回取った値をブラウザに覚えておき、
// 開いたらまずそれを出して、裏で取り直して差し替える。覚えるのはこの PC のブラウザの中だけ（消えても、ふつうに取り直すだけ）
function lastGet(key) { try { return JSON.parse(localStorage.getItem("focus-last-" + key) || "null"); } catch { return null; } }
function lastSet(key, v) { try { localStorage.setItem("focus-last-" + key, JSON.stringify({ at: Date.now(), v })); } catch {} }
