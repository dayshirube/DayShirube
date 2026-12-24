// Language of the guide photos: GUIDE_LANG=en takes them on the English screens (default: ja).
// L() turns the Japanese sample text and button names used by the photo scripts into English, phrase by phrase.
// Headings that the app looks for in the daily plans (## 時間割 …) are not listed, so they stay as they are.
const path = require("node:path");

const lang = process.env.GUIDE_LANG === "en" ? "en" : "ja";
const EN = {
  // People and projects
  "田中さん": "Alex", "鈴木さん": "Sam", "山本さん": "Robin", "佐藤": "Jordan",
  "企画部": "Planning", "部長": "Manager", "報告先": "Reports to", "デザイナー": "Designer", "同僚": "Colleague", "制作会社の課題": "Agency tickets", "制作会社": "Web agency", "担当": "Contact", "取引先": "Partner",
  "予算, 優先順位": "budget, priorities", "進み具合, 判断が要ること": "progress, decisions needed", "画面のデザイン": "screen design", "Web 制作": "web production",
  "Web サイトのリニューアル": "Website redesign", "営業資料の見直し": "Sales materials update", "short: 営業": "short: Sales", "その他・庶務": "Other and admin", "short: 庶務": "short: Admin", "どの大枠にも入らない庶務・手続き系のタスクを管理する": "Keep track of admin tasks that fit no other project",
  "3月末に新しいサイトを公開するための作業フォルダです。": "The work folder for launching the new site at the end of March.", "3月末に新しいサイトを公開する": "Launch the new site at the end of March", "新しい料金に合わせて資料をそろえる": "Bring the materials in line with the new prices",
  // Tasks
  "トップページの構成を決める": "Decide the home page layout", "3案を比べて1つに絞る": "Compare the three options and pick one", "制作会社から見積もりをもらう": "Get a quote from the agency", "山本さんの見積もり": "Robin’s quote",
  "新しいサイトの公開日を決める": "Set the launch date", "定例で田中さんに相談する": "Ask Alex at the weekly meeting", "原稿の書き方をそろえる": "Agree on a writing style", "用語の一覧を作る": "List the terms we use", "今のサイトのアクセスを調べる": "Check traffic on the current site",
  "料金表を新しくする": "Update the price list", "新しい料金を表に入れる": "Enter the new prices", "事例を2件足す": "Add two case studies", "載せてよい事例を田中さんに聞く": "Ask Alex which cases we can use",
  // Plans and notes
  "プロジェクト定例": "Weekly meeting", "朝会のメモ": "Morning meeting notes", "朝会": "Morning meeting", "トップページの構成を3案から1つに絞る": "Choose one of the three home page layouts", "定例で公開日の相談をする": "Discuss the launch date at the weekly meeting",
  "メール・チャットの確認": "Check mail and chat", "細切れ作業": "Small tasks", "昼休み": "Lunch break", "定例の準備": "Prepare for the meeting", "相談することをまとめる": "List what to discuss", "公開日を相談する": "Discuss the launch date", "振り返りと明日の計画": "Look back and plan tomorrow",
  "進行中のタスクを1つ進める": "Move one task forward", "予定どおり進んだ": "Went as planned",
  "鈴木さん: トップページのデザイン案が3つそろった": "Sam: three home page designs are ready", "見積もりは山本さんから明後日に届く予定": "Robin will send the quote the day after tomorrow", "## やること": "## To do", "3案を比べて、昼までに1つに絞る": "Compare the three options and pick one by noon", "公開日の候補を定例に持っていく": "Bring possible launch dates to the weekly meeting",
  // Launcher
  "連絡・会議": "Messages and meetings", "会社のメール": "Work mail", "チームのチャット": "Team chat", "title: メール": "title: Mail", "title: チャット": "title: Chat", "name: 資料": "name: Documents", "共有ドライブ": "Shared drive", "部の共有フォルダ": "The team’s shared folder", "予算の表": "Budget sheet", "今期の予算": "This term’s budget", "今のサイト": "Current site",
  // Documents
  "| フォルダ | 中身 |": "| Folder | Contents |", "作った資料": "Finished documents", "議事録": "Minutes", "01_設計_トップページの構成": "01_design_Home page layout", "02_手順_原稿の書き方": "02_guide_Writing style", "トップページの構成": "Home page layout", "最終更新": "Last updated", "## 要約": "## Summary",
  "| 項目 | 内容 |": "| Item | Details |", "初めて来た人が、3秒で何の会社か分かる": "New visitors see what we do within three seconds", "| 目的 |": "| Purpose |", "新しいお客さま": "New customers", "| 対象 |": "| Audience |", "案Bで進める（定例で最終確認）": "Go with option B (confirm at the weekly meeting)", "| 結論 |": "| Decision |",
  "## 3つの案": "## Three options", "| 案 | 中身 | 良い点 | 気になる点 |": "| Option | Contents | Good | Concern |", "大きな写真と一言": "A large photo and one line", "印象に残る": "Memorable", "情報が少ない": "Little information", "一言と3つの強み": "One line and three strengths", "分かりやすい": "Easy to understand", "写真が小さい": "Small photo", "事例を並べる": "A list of case studies", "信頼できる": "Builds trust", "長くなる": "Gets long",
  "## 次にやること": "## Next steps", "案Bの文言を鈴木さんと決める": "Agree on the wording of option B with Sam", "定例で田中さんに確認する": "Confirm with Alex at the weekly meeting", "原稿の書き方": "Writing style", "1文は短く": "Keep sentences short", "用語は一覧にそろえる": "Use the terms on the list",
  // Chats
  "サイトの公開手順を整理": "Sort out the launch steps", "公開前の確認事項": "Checks before launch", "サイト公開の準備": "Prepare the site launch", "公開前のチェックリストを更新して": "Update the pre-launch checklist",
  "公開前のチェックリストを更新しました。\n\nスマホでの表示、問い合わせフォーム、公開日の案内を確認できるようにしました。公開日は定例で決めましょう。": "I’ve updated the pre-launch checklist.\n\nIt now covers the phone layout, the contact form and the launch announcement. Let’s set the date at the weekly meeting.",
  "公開前のリンクを確認する": "Check links before launch", "公開前の設定を確認する": "Check the settings before launch", "問い合わせ対応をまとめる": "Summarize support replies", "初回設定の案内を整える": "Improve the setup guide", "先週の会議メモを整理する": "Tidy last week’s meeting notes", "プログラムを実行します。": "Runs a program.",
  "トップページの相談": "Home page ideas", "トップページの構成案を見せて": "Show me the home page layouts", "構成案を右に開きました。3案のうち、どれで進めるか決めましょう。": "I’ve opened them on the right. Let’s decide which of the three to use.",
  "明日の予定は？": "What’s on tomorrow?", "午後は**会議**です。午前中に資料を確認しましょう。": "You have a **meeting** in the afternoon. Let’s check the documents in the morning.", "午後は会議です。": "You have a meeting in the afternoon.",
  "**大きな組み直しは要りません。** 定例は15時15分に終わるので、料金表づくりの開始を5分だけ遅らせましょう。": "**No big changes needed.** The weekly meeting will end at 15:15, so start the price list just 5 minutes later.", "5分だけ遅らせましょう": "just 5 minutes later", "定例が15分延びたら、どうしよう？": "What if the weekly meeting runs 15 minutes over?",
  "スマホから資料を追加する": "Add documents from a phone", "公開日を決める": "Set the launch date", "構成案を共有した": "Shared the layout options",
  // Other sample values
  "ときどき見る": "Now and then", "琥珀と緑": "Amber and green", "仕事用 Mac": "Work Mac", "仕事用 iPhone": "Work iPhone", "朝の散歩": "Morning walk", "共有予定表": "Team calendar", "動画の書き出し": "Video export", "ブラウザ": "Browser", "表計算": "Spreadsheet", "チャット": "Chat",
  "編集だけ": "Edits only", "既定": "Default", "標準": "Standard", "高速": "Fast",
  "いまは落ち着いています。重くなったら「30 秒見張る」で原因をつかめます。": "All calm right now. If it slows down, watch it for 30 seconds to find the cause.",
  // Names of buttons and labels on screen
  "土日を表示": "Show weekends", "接続中": "Connected", "読み込み中…": "Loading…", "Opus の高速モード": "Fast mode for Opus",
};
const keys = Object.keys(EN).sort((a, b) => b.length - a.length);
const words = lang === "ja" ? s => s : s => keys.reduce((text, key) => text.replaceAll(key, EN[key]), s);
const L = value => typeof value === "string" ? words(value)
  : Array.isArray(value) ? value.map(L)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, L(item)])) : value;

module.exports = { lang, L, locale: lang === "en" ? "en-US" : "ja-JP", images: path.resolve(__dirname, `../app/guide/${lang}/images`) };
