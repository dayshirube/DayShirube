// Local lexical ranking. Suggestions never become associations until opened or pinned.
const normalize = text => String(text || "").normalize("NFKC").toLowerCase();
const stop = new Set("する した して できる ため これ こと ない よう から まで いる ある もの です ます だけ 確認 追加 変更 対応 修正 実装 設定 作業 画面 資料 タスク 機能 開発 準備 検証 テスト 予定 今回 本体 手順 方法 更新 利用 改善 整理 一覧 開始 完了 終了 見る 作る 直す 決める 使う 本人 試す 試し ページ dev tests artifacts 仕組み アプリ 範囲 一般 リリース 公開 管理 決め 分け 作り 試験 見直す 継続 動かせる 新しい パック 検討 方法 改善 同じ 使い 必要 優先 今後 つける 現在 変更 予定 実際 用意 みんな the for and with from this that new test docs readme update guide review html pdf png docx pptx jpg".split(" "));
const segmenter = Intl.Segmenter && new Intl.Segmenter("ja", { granularity: "word" });
function terms(text) {
  const words = new Set();
  for (const {segment, isWordLike} of segmenter.segment(normalize(text).slice(0, 500))) {
    if (!isWordLike || stop.has(segment) || segment.length < 2 || /^[\d_]+$/.test(segment)
        || /^[ぁ-ゖー]+$/.test(segment) || /^[a-z]{1,2}$/.test(segment)) continue;
    words.add(segment);
    if (words.size === 24) break;
  }
  // Preserve compounds that the word segmenter splits (e.g. proper names).
  for (const [part] of normalize(text).slice(0, 250).matchAll(/[一-龠々]{3,8}|[ァ-ヴー]{4,}/gu)) {
    if (!stop.has(part)) words.add(part);
  }
  return words;
}
const cache = new WeakMap();
function candidates(paths, project) {
  if (!cache.has(paths)) cache.set(paths, new Map());
  const groups = cache.get(paths);
  if (!groups.has(project)) {
    const rows = [];
    for (const doc of paths.values()) {
      if (doc.project !== project || /(?:^|\/)(?:dist|build|out|prototypes|artifacts|template|coverage|changelog\.d|node_modules|vendor|tests?|images|screenshots|archive)\//i.test(doc.rel)
          || /^(?:AGENTS|CLAUDE|TASKS|CHANGELOG)\.md$/i.test(doc.rel)) continue;
      const name = normalize(doc.rel.split("/").pop().replace(/\.[^.]+$/, "")).replace(/[_-]/g, " ");
      const text = normalize(doc.title) + " " + name;
      rows.push({doc, text, latin:new Set(text.match(/[a-z0-9]+/g))});
    }
    groups.set(project, rows);
  }
  return groups.get(project);
}
function matches(d, word) {
  return /^[a-z0-9]+$/.test(word) ? d.latin.has(word) : d.text.includes(word);
}
export function recommendDocuments(task, paths, tasks, history, excluded) {
  const project = task.project.id;
  if (!project || !segmenter) return [];
  const docs = candidates(paths, project);
  if (!docs.length) return [];
  const main = terms(task.title);
  const common = new Set();
  const peers = tasks.filter(t => t.project.id === project);
  for (const word of main) {
    if (peers.filter(t => normalize(t.title).includes(word)).length > Math.max(4, peers.length * .12)) common.add(word);
  }
  const words = new Set([...main, ...terms(task.next_action)]);
  const scores = new Map();
  function score(doc) {
    if (!scores.has(doc.path)) scores.set(doc.path, {doc, points:0, words:[], used:false});
    return scores.get(doc.path);
  }
  for (const word of words) {
    const hits = docs.filter(d => matches(d, word));
    if (!hits.length || hits.length > Math.max(3, docs.length * .12)) continue;
    const weight = (common.has(word) ? .3 : 1) * Math.log(1 + docs.length / hits.length) * (main.has(word) ? 1 : .35) * Math.min(2, word.length / 3);
    for (const {doc} of hits) {
      const row = score(doc);
      row.points += weight;
      row.words.push(word);
    }
  }
  for (const other of tasks) {
    if (other.id === task.id || other.project.id !== project || !history[other.id] || other.status === "dropped") continue;
    const shared = [...terms(other.title)].filter(word => main.has(word) && !common.has(word) && word.length >= 3);
    if (!shared.length) continue;
    for (const [path, entry] of Object.entries(history[other.id])) {
      const doc = paths.get(path);
      if (!doc || doc.project !== project || entry.state === "hide" || !(entry.read || entry.made || entry.state === "pin")) continue;
      const row = score(doc);
      if (!row.used) row.points += entry.state === "pin" ? 5 : entry.made ? 3 : 1.5;
      row.used = true;
    }
  }
  const seen = new Set();
  return [...scores.values()].filter(r => !excluded.has(r.doc.path) && !history[task.id]?.[r.doc.path]?.state
    && (r.used || (r.words.some(w => main.has(w) && ((w.length >= 3 && !common.has(w)) || r.words.length > 1))
      && r.points >= Math.min(3, Math.log(1 + docs.length)))))
    .sort((a,b) => b.points - a.points || a.doc.path.localeCompare(b.doc.path))
    .filter((r, i, ranked) => {
      if (!r.used && r.points < ranked[0].points * .35) return false;
      const title = normalize(r.doc.title || r.doc.rel);
      if (seen.has(title)) return false;
      seen.add(title);
      return true;
    }).slice(0,3);
}

// The original list stays in place even when the search is slow or unavailable.
export function bodyQuery(task) {
  if (!task.project.id || !segmenter) return null;
  const words = [...terms(task.title)].filter(w => w.length <= 64).slice(0, 24);
  if (!words.length) return null;
  const params = new URLSearchParams({project:task.project.id});
  for (const word of words) params.append("word", word);
  return params;
}

export function bodyMatches(task, paths, history, excluded, original, hits) {
  const seen = new Set(original.map(r => normalize(r.doc.title || r.doc.rel)));
  const blocked = new Set([...excluded, ...original.map(r => r.doc.path)]);
  const extra = [];
  for (const {path, snippet} of hits) {
    if (original.length + extra.length >= 3) break;
    const doc = paths.get(path);
    if (!doc || doc.project !== task.project.id || blocked.has(path) || !snippet || history[task.id]?.[path]?.state) continue;
    const title = normalize(doc.title || doc.rel);
    if (seen.has(title)) continue;
    seen.add(title);
    extra.push({doc, snippet});
  }
  return extra;
}
