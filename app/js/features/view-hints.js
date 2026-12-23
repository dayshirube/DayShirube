"use strict";

// Only the host page gets hints. Embedded packs keep their own controls and focus.
const viewHints = (() => {
  const messages = {
    "today": () => personalToday() ? tr("{0}{1} で日付を移動 ・ {2} で勤務の時間割へ", hintKeys("⇧←", "⇧→", "x")) : tr("{0}{1} で日付を移動 ・ {2} で自分時間へ", hintKeys("⇧←", "⇧→", "x")),
    "board": () => {
      if (document.body.classList.contains("dragging")) return tr("移動先の列で離す ・ {0} で取り消す", hintKeys("Esc"));
      return EDIT ? tr("カードをクリックで詳細 ・ 別の列にドラッグで状態を変更") : tr("カードをクリックで詳細 ・ {0} で検索", hintKeys("/"));
    },
    "docs": () => docsKeyText(),
    "memo": () => {
      if (!SERVED) return "";
      if (MEMO.mode === "view") return tr("プレビュー中 ・ {0} で見たまま編集へ", hintKeys("x"));
      if (MEMO.mode === "split") return tr("{0}+{1} で太字 ・ {0}+{2} でリンク ・ {3} で字下げ", hintKeys("Ctrl", "B", "K", "Tab"));
      if (document.querySelector("body > .mdb-menu:not([hidden])")) return tr("{0}{1} で選択 ・ {2} で挿入 ・ {3} で閉じる", hintKeys("↑", "↓", "Enter", "Esc"));
      return tr("行頭に {0} で挿入 ・ {1} でメモをリンク ・ {2} でメンバー", hintKeys("/", "[[", "@"));
    },
    "projects": () => tr("「完了も表示」で終了したタスクも確認"),
    "people": () => tr("{0}{1} で表示を切り替え ・ 名前をクリックで詳細", hintKeys("⇧←", "⇧→")),
    "retro": () => tr("両端の矢印で週を移動 ・ 「今週」で戻る"),
    "launcher": () => tr("{0}{1} で表示を切り替え ・ クリックで開く", hintKeys("⇧←", "⇧→")),
    "minutes": () => tr("左の一覧から選んで開く ・ 「議事録を取り込む」で追加"),
    "claude": () => tr("{0}{1} でタブを移動", hintKeys("⇧←", "⇧→")),
    "toolbox": () => tr("{0} でスキルを検索", hintKeys("/")),
    "toolbox-rules": () => tr("「場所」で確認するフォルダを切り替え"),
    "ai-history": () => tr("種類や期間で履歴を絞り込む"),
    "bots": () => tr("一覧から bot を選んで会話を開く"),
    "chat": () => tr("設定の「AI」で使う AI を確認"),
    "settings": () => tr("{0}{1} で移動 ・ {2} で開く", hintKeys("↑", "↓", "Enter")),
    "apps": () => tr("{0}{1} でタブを移動 ・ 「取り直す」で一覧を更新", hintKeys("⇧←", "⇧→")),
    "pc": () => tr("{0}{1} でタブを移動 ・ 「更新」で最新の状態を確認", hintKeys("⇧←", "⇧→")),
    "pc-processes": () => tr("「更新」で負荷の高いプロセスを確認"),
    "pc-disk": () => tr("{0}{1} で PC のタブを移動", hintKeys("⇧←", "⇧→")),
    "pc-settings": () => tr("{0}{1} で PC のタブを移動", hintKeys("⇧←", "⇧→")),
    "packs": () => tr("名前やキーワードでパックを検索"),
    "guide": () => tr("{0}{1} で移動 ・ {2} で開く", hintKeys("↑", "↓", "Enter")),
    "week": () => tr("{0}{1} で表示を切り替え ・ 「今週」で戻る", hintKeys("⇧←", "⇧→")),
    "calendar": () => tr("{0}{1} で表示を切り替え ・ 「今月」で戻る", hintKeys("⇧←", "⇧→")),
    "long": () => tr("{0} でリストへ切り替え", hintKeys("x")),
    "jira": () => tr("チケット番号を選んで詳細を確認"),
    "ai-sessions": () => tr("「判断待ち」で返事が必要な依頼を確認"),
    "attendance": () => tr("「月の勤怠」で勤務時間を確認 ・ 「休暇」で残りを確認"),
    "body-make": () => tr("計測を記録して体型の変化を見比べる"),
    "cloud-costs": () => tr("気になる時間帯を選んで原因を確認 ・ 「費用」で月末の見込みを確認"),
    "document-organizer": () => tr("「確認待ち」で整理案と原文を見比べる"),
    "english": () => tr("「話す」で会話を始める ・ 「表現帳」で復習"),
    "notebook": () => tr("知りたいことを入力して学習を始める"),
    "pm": () => tr("ガントで日程を確認 ・ WBS で課題の内訳を確認"),
    "reading-log": () => tr("「本を登録」で追加 ・ 「本棚」で探す"),
    "slide-deck": () => tr("新しい資料は右下のチャットで依頼"),
    "travel-planner": () => tr("「新しい旅」で旅程を作成 ・ 「AIと相談」で候補を探す"),
    "travel-split": () => tr("メンバーと立て替えた金額を登録して精算額を確認"),
    "trend-watch": () => tr("記事を開いて出典を確認 ・ 気になった点を AI に質問"),
    "wardrobe": () => tr("「服を登録」で写真を追加 ・ 「試着室」で組み合わせを確認"),
  };

  function current(view, route) {
    if (route === "notebook" && view.querySelector("#nbAsk")) return tr("質問を入力 ・ {0}+{1} で AI に聞く", hintKeys("Ctrl", "Enter"));
    if (route === "chat" || route === "bots") {
      if (view.querySelector(".chat-input:enabled, #botInput:enabled")) return tr("{0} で送信 ・ {1}+{0} で改行", hintKeys("Enter", "Shift"));
    }
    if (route === "claude" && view.querySelector(".cl-agents")) return tr("{0} で AI を切り替え", hintKeys("x"));
    if (route === "long" && state.longMode === "list") return tr("{0} でタイムラインへ切り替え", hintKeys("x"));
    if (route === "packs") {
      if (packManageOpen()) return tr("一覧から使うパックを選んでオン・オフ");
      if (packCreateOpen()) return tr("作ったパックの版や公開状況を確認");
    }
    if (Object.hasOwn(messages, route)) return messages[route]();
    const pack = packAiOf(route);
    if (pack && SERVED) return tr("右下のきらめきから「{0}」の使い方を AI に質問", { 0: esc(pack.name) });
    return tr("{0} でショートカット一覧 ・ {1} で次の操作へ", hintKeys("?", "Tab"));
  }

  // Packs can change their own content without repainting the entire screen.
  function focusedHint(route, target) {
    if (route === "attendance" && target.closest("[data-at-day]")) return tr("{0} でこの日の勤怠を編集", hintKeys("Enter"));
    if (route === "reading-log" && target.closest("[data-rl-ac-week]")) return tr("{0}{1} で週を移動", hintKeys("←", "→"));
    if (route === "travel-planner" && target.closest(".tr-edition")) return tr("{0}{1} で旅のしおりを移動", hintKeys("←", "→"));
    if (route === "english" && target.matches("[data-en-text]")) return tr("{0} で送信 ・ {1}+{0} で改行", hintKeys("Enter", "Shift"));
    if (route === "packs" && target.id === "packSearch") return tr("入力して候補を絞る ・ {0} で次の項目へ", hintKeys("Tab"));
    return "";
  }

  // Read the current controls only when help opens, before focus moves to the dialog.
  function forShortcuts(view) {
    const route = view.dataset.route;
    if (!route || route === "start") return null;
    const a = document.activeElement;
    let text = listKeys.hint(view, a) || focusedHint(route, a) || current(view, route);
    if (["board", "projects", "people", "calendar", "week", "long", "launcher", "minutes"].includes(route) &&
        !document.body.classList.contains("dragging") &&
        (a === document.body || a.closest(".page-head .seg, #nav a.active")) && listKeys.hasRows(view)) {
      text += tr(" ・ {0} で一覧へ", hintKeys("↓"));
    }
    if (!text) return null;
    const line = document.createElement("span");
    line.innerHTML = text;
    return line;
  }

  return { forShortcuts };
})();
