// Run with node tests/ui-languages.cjs. No browser or AI account required.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "../app");
const context = vm.createContext({
  window: {}, document: {documentElement: {}, addEventListener() {}, querySelectorAll: () => []},
});
const evaluate = source => vm.runInContext(source, context);
const catalogScripts = page => Array.from(page.matchAll(
  /src="(js\/(?:locales\/[\w-]+|core\/i18n|features\/(?:allowance-overview|spare-plans|chat-routing))\.js)"/g
), ([, file]) => Object.assign(new vm.Script(fs.readFileSync(path.join(root, file), "utf8"), {filename: file}), {filename: file}));
const desktop = fs.readFileSync(path.join(root, "index.html"), "utf8");
const desktopCatalog = catalogScripts(desktop);
for (const script of desktopCatalog) script.runInContext(context);
const mobile = fs.readFileSync(path.join(root, "m.html"), "utf8");
const mobileCatalog = catalogScripts(mobile);
const mobileScripts = new Set(Array.from(mobile.matchAll(/src="(js\/[\w/-]+\.js)"/g), ([, file]) => path.join(root, file)));
const mobileKeys = new Set(["今日", "タスク", "メモ", "資料", "チャット", "その他", "画面", "標準の画面", "パック", "画像 {0} を拡大"]);
for (const [, key] of mobile.matchAll(/data-l10n="([^"]+)"/g)) mobileKeys.add(key);
const codes = evaluate("Object.keys(UI_LANGUAGES)");
const balanced = text => {
  let depth = 0;
  for (const char of text) {
    if ("(（".includes(char)) depth++;
    if (")）".includes(char) && --depth < 0) return false;
  }
  return depth === 0;
};
const placeholders = text => (text.match(/\{\w+\}/g) || []).sort();
const markers = text => (text.match(/[🔒🔑⚠🎯💬]/gu) || []).sort();
assert.equal(codes.length, 10);
const english = evaluate("UI_MESSAGES_EN");
const desktopScripts = new Set(Array.from(desktop.matchAll(/src="(js\/[\w/-]+\.js)"/g), ([, file]) => path.join(root, file)));
const phoneOnly = file => mobileScripts.has(file) && !desktopScripts.has(file);
const translations = evaluate("UI_TRANSLATIONS");
// Every Japanese message passed to tr() as a literal needs an English entry (and so, by the check above, all columns).
const used = [];
const scripts = directory => fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
  const file = path.join(directory, entry.name);
  if (entry.isDirectory()) return ["locales", "vendor"].includes(entry.name) ? [] : scripts(file);
  return entry.name.endsWith(".js") ? [file] : [];
});
for (const file of [...scripts(path.join(root, "js")), ...scripts(path.join(root, "../packs"))]) {
  const source = fs.readFileSync(file, "utf8").split("\n").filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n");
  for (const [, locale] of source.matchAll(/^import ["'](\.\.\/locales\/[\w-]+\.js)["'];/gm)) {
    const script = new vm.Script(fs.readFileSync(path.resolve(path.dirname(file), locale), "utf8"), {filename: locale});
    desktopCatalog.push(script);
    script.runInContext(context);
  }
  const hasTranslationHelper = /\bconst t = \([^()\n]*\) => \w+\(tr\(/.test(source);
  const calls = hasTranslationHelper ? /\btr?\(/g : /\btr\(/g;
  for (const call of source.matchAll(calls)) {
    // Walk the first argument only, so that both sides of tr(a ? "…" : "…") are collected.
    for (let i = call.index + call[0].length, depth = 1; i < source.length; i++) {
      const char = source[i];
      if (char === '"') {
        const literal = /^"(?:[^"\\\n]|\\.)*"/.exec(source.slice(i))?.[0];
        if (!literal) break;
        const compared = /===?\s*$/.test(source.slice(call.index, i));
        const key = JSON.parse(literal.replace(/\\'/g, "'"));
        if (!compared && (/[\u3040-\u30ff\u4e00-\u9fff]/.test(key) || key === "、")) {
          if (mobileScripts.has(file)) mobileKeys.add(key);
          used.push([file, key]);
        }
        i += literal.length - 1;
        continue;
      }
      if (char === "`" || (char === "," && depth === 1)) break;
      if ("([{".includes(char)) depth++;
      if (")]}".includes(char) && --depth === 0) break;
    }
  }
}
// The phone page has message files of its own. Their rows get the same checks, but a desktop script cannot rely on them.
const desktopKeys = new Set(Object.keys(english));
const desktopFiles = new Set(desktopCatalog.map(({filename}) => filename));
for (const script of mobileCatalog) if (!desktopFiles.has(script.filename)) script.runInContext(context);
// A deferred catalog only covers its own renderers. Other screens still need their
// messages at startup, even if opening a different screen would register them.
const deferred = new Map();
function registerDeferred(files, sources) {
  const scripts = sources.map(source => {
    const filename = path.join(root, source);
    return new vm.Script(fs.readFileSync(filename, "utf8"), {filename});
  });
  const scope = vm.createContext({window: {}, DSUI: {}, UI_MESSAGES_EN: {}, UI_TRANSLATIONS: {}});
  for (const script of scripts) script.runInContext(scope);
  const catalog = {scripts, english: scope.UI_MESSAGES_EN, translations: scope.UI_TRANSLATIONS};
  for (const file of files) deferred.set(path.join(root, file), catalog);
}
// chpLoadVisual in chat-panel.js and meetingPrepSlot in today.js.
registerDeferred(["chat-visual", "chat-visual-library", "chat-visual-preview"].map(name => `js/features/${name}.js`),
  ["js/locales/chat-visual.js"]);
const prep = ["meeting-prep", "work-compare", "work-ahead"];
registerDeferred(prep.map(name => `js/features/${name}.js`), prep.map(name => `js/locales/${name}.js`));
// Both scripts install messages for the review card before review.js runs.
const sessions = "../packs/ai-sessions/";
registerDeferred(["follow.js", "brief.js", "review.js"].map(name => sessions + name),
  [sessions + "follow.js", sessions + "brief.js"]);
const deferredCatalogs = new Set(deferred.values());
const missing = used.filter(([file, key]) => phoneOnly(file) ? !Object.hasOwn(english, key)
  : !desktopKeys.has(key) && !Object.hasOwn(deferred.get(file)?.english ?? {}, key))
  .map(([file, key]) => `${path.relative(path.join(root, ".."), file)}: ${key}`);
assert.deepEqual(missing, [], "Add these messages to app/js/locales");
for (const key of ["勤務前", "月の勤怠", "雑談", "動画", "ダッシュボード", "ガント", "抜き書きを削除"]) {
  assert.ok(Object.hasOwn(english, key), key);
}
function checkCatalog({english, translations}) {
  for (const key of Object.keys(english)) assert.ok(Object.hasOwn(translations, key), key);
  for (const [key, row] of Object.entries(translations)) {
    assert.ok(Object.hasOwn(english, key), `Missing English entry: ${key}`);
    assert.equal(row.length, 8, key);
    const source = english[key];
    const availability = /空き|空い|未使用 .*GB|実行枠/.test(key) && !/無料/.test(key);
    const literals = (key.match(/[\w.-]+\.(?:json|ya?ml|md|toml|py|js)\b|\b(?:taskreview|decisions|auto_approve|PreToolUse|report_to)\b/g) || [])
      .filter(token => source.includes(token));
    for (const text of row) {
      assert.ok(text.trim() || english[key] === "", key);
      assert.ok(!/[▁�]/.test(text), key);
      assert.deepEqual(markers(text), markers(key), key);
      assert.ok(!/Stencils|@\s*info:\s*status|[♪ღ]|_BAR_/.test(text), key);
      if (availability) {
        assert.doesNotMatch(text, /免费|免費|무료|miễn phí|gratis|gratuit|kostenlos|grátis/i, key);
      }
      if (/試用/.test(key)) {
        assert.doesNotMatch(text, /审讯|審訊|审判|審判|재판|phiên tòa|\bjuicio\b|tribunal|Gerichtsverfahren|procès/i, key);
      }
      if (/申請|案/.test(key)) assert.doesNotMatch(text, /cầu hôn|求婚|청혼|demande en mariage/i, key);
      if (/枠|時間帯|空き/.test(key)) assert.doesNotMatch(text, /tragaperras|machines? à sous|caça-níqueis|Spielautomat/i, key);
      if (key.includes("${") && source.includes("${")) {
        assert.equal(text.split("$").length, source.split("$").length, key);
      }
      for (const literal of literals) assert.ok(text.includes(literal), `${key}: ${literal} missing in ${text}`);
      if (key.includes("|")) {
        const parts = text.split("|");
        assert.equal(parts.length, key.split("|").length, key);
        assert.ok(parts.every(part => part.trim()), key);
      }
      // Typical damage left by machine translation: lost brackets, HTML entities, filler tokens and language tags.
      if (balanced(source)) assert.ok(balanced(text), `${key}: ${text}`);
      if (!/&(quot|amp|lt|gt);|_{2,}/.test(source)) assert.ok(!/&(quot|amp|lt|gt);|_{2,}/.test(text), `${key}: ${text}`);
      assert.ok(!/中文\(/.test(text), `${key}: ${text}`);
      for (const brand of ["DayShirube", "Claude", "Codex", "GitHub", "OpenAI", "Haiku", "Opus"]) {
        if (key.includes(brand) && source.includes(brand)) assert.ok(text.includes(brand), `${key}: ${text}`);
      }
      assert.deepEqual(text.match(/https?:\/\/[^\s()（）]+/g) || [], (english[key] ?? key).match(/https?:\/\/[^\s()（）]+/g) || [], key);
      assert.deepEqual(placeholders(text), placeholders(english[key] ?? key), key);
    }
  }
}
checkCatalog({english, translations});
for (const catalog of deferredCatalogs) checkCatalog(catalog);
for (const code of codes) {
  context.code = code;
  evaluate("setUiLanguage(code)");
  assert.equal(context.document.documentElement.lang, code);
  assert.ok(Intl.DateTimeFormat.supportedLocalesOf(evaluate("uiLocale()")).length);
  assert.equal(evaluate('tr("PROJ-123")'), "PROJ-123");
  assert.match(evaluate("uiMinutes(75)"), /1.*15/);
  if (code === "de") {
    assert.equal(evaluate('tr("あと{count}日", {count: 1})'), "Noch 1 Tag");
    assert.equal(evaluate('tr("あと{count}日", {count: 3})'), "Noch 3 Tage");
    assert.equal(evaluate('tr("{count}営業日超過", {count: 1})'), "1 Arbeitstag überfällig");
  }
}
console.log("Ten display languages and all translation placeholders checked");

// A saved language is selected before some feature scripts register their messages.
function coldStart(scripts, code) {
  const sandbox = vm.createContext({
    window: {TASK_DATA: {ui: {language: code}}}, DSUI: {},
    document: {documentElement: {}, addEventListener() {}, querySelectorAll: () => []},
  });
  for (const script of scripts) script.runInContext(sandbox);
  assert.equal(sandbox.document.documentElement.lang, code);
  return {tr: vm.runInContext("tr", sandbox), sandbox};
}
for (const code of codes) {
  context.code = code;
  evaluate("setUiLanguage(code)");
  const switched = evaluate("tr");
  const {tr: desktopTr, sandbox} = coldStart(desktopCatalog, code);
  const {tr: mobileTr} = coldStart(mobileCatalog, code);
  const column = ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].indexOf(code);
  for (const key of mobileKeys) {
    assert.ok(Object.hasOwn(english, key), key);
    assert.equal(mobileTr(key), switched(key), `Mobile ${code}: ${key}`);
  }
  for (const key of Object.keys(english)) {
    const expected = code === "ja" ? key : code === "en" ? english[key] : translations[key][column];
    assert.equal(switched(key), expected, `Language switch ${code}: ${key}`);
    if (desktopKeys.has(key)) assert.equal(desktopTr(key), expected, `Desktop ${code}: ${key}`);
  }
  for (const catalog of deferredCatalogs) {
    for (const script of catalog.scripts) script.runInContext(sandbox);
    for (const [key, en] of Object.entries(catalog.english)) {
      if (desktopKeys.has(key)) continue; // A pack may supply a fallback for an existing label.
      const expected = code === "ja" ? key : code === "en" ? en : catalog.translations[key][column];
      assert.equal(desktopTr(key), expected, `Deferred ${code}: ${key}`);
    }
  }
}
console.log(`Cold starts checked for ${codes.length} languages: ${desktopKeys.size} desktop, ${mobileKeys.size} mobile messages`);

for (const keys of [["許可", "拒否"], ["ログインが必要", "ログイン済み"], ["連携する", "解除する"],
                    ["確認なし（制限なし）", "確認なし（作業範囲内）", "範囲外の操作は確認"]]) {
  for (let column = 0; column < 8; column++) {
    const labels = keys.map(key => translations[key][column]);
    assert.equal(new Set(labels).size, keys.length, labels.join(" / "));
  }
}
assert.equal(translations["解除する"][2], "연결 해제");
assert.equal(translations["ログイン済み"][0], "已登录");

for (const [left, right] of [
  ["オン", "オフ"], ["更新順", "残量順"], ["晴れ", "消去"],
  ["終日", "毎日"], ["完了にする", "未完了に戻す"], ["前の週", "次の週"],
  ["前の月", "次の月"], ["予定を追加", "予定を編集"], ["見積", "実績"],
  ["今すぐ送る", "送信待ち"], ["高", "中"], ["中", "低"], ["高", "低"],
  ["購読する", "購読を解除"], ["予定通知をオン", "予定通知をオフ"], ["通知を再開", "通知を停止"],
  ["未保存", "保存済み"], ["未実行", "実行結果不明"], ["結果不明", "成功"],
  ["行を追加", "列を追加"], ["子ページを出す", "子ページをたたむ"],
  ["新しいファイルを作るときのアクセス権の設定を確認しようとしています。", "新しいファイルを作るときのアクセス権を設定しようとしています。"],
]) {
  for (let i = 0; i < 8; i++) {
    assert.notEqual(translations[left][i], translations[right][i], left + " / " + right);
  }
}
assert.equal(translations["終日"][2], "하루 종일");
assert.equal(translations["空き時間"][2], "빈 시간");
assert.equal(translations["議事録"][0], "会议纪要");

// Words whose English is ambiguous ("Polish", "Clear", "Power") must follow the Japanese meaning.
for (const [key, column, text] of [
  ["空き {0}", 2, "여유 시간 {0}"], ["オフ", 6, "Aus"], ["AI の利用枠が残りわずかです", 0, "AI 剩余额度不多了"],
  ["文章を整える", 4, "Pulir el texto"], ["時刻を解除", 6, "Zeit entfernen"], ["電源", 0, "电源"],
  ["Haiku（速い）", 0, "Haiku（快速）"], ["件", 6, " Einträge"], ["最新にする", 6, "Aktualisieren"],
  ["未読", 2, "읽지 않음"], ["再開", 6, "Fortsetzen"], ["通知を再開", 0, "恢复通知"],
  ["外部送信・公開", 2, "외부 전송 또는 공개"], ["未実行", 3, "Chưa thực hiện"], ["締切", 3, "Hạn chót"],
  ["空き", 0, "空闲时间"], ["行を追加", 3, "Thêm hàng"], ["列を追加", 3, "Thêm cột"],
  ["行を追加", 1, "新增列"], ["列を追加", 1, "新增欄"], ["見えない文字", 4, "Caracteres invisibles"],
]) assert.equal(translations[key][column], text);
