// Numbers for the screen. The verdict of each change is computed by collect.py, not here.
const Coach = (() => {
  const { date } = DSUI;
  // Lower is better for every measure. Keep the keys in step with MEASURES in collect.py.
  const MEASURES = {
    turn: { label: "1往復の代金", top: "cost", bottom: "turns", fmt: (v) => usd(v, 2) },
    ctx: { label: "1回に読む量", top: "ctx", bottom: "calls", fmt: tok },
    steps: { label: "1往復の手数", top: "calls", bottom: "turns", fmt: (v) => `${v.toFixed(1)}手` },
    long: { label: "長い会話の読み直し", top: "long", bottom: "cost", scale: 100, fmt: pct },
    rebuild: { label: "キャッシュの作り直し", top: "rebuild", bottom: "cost", scale: 100, fmt: pct },
    big: { label: "大きな出力（100手あたり）", top: "big_n", bottom: "calls", scale: 100, fmt: (v) => `${v.toFixed(1)}回` },
    start: { label: "会話の始めの量", top: "start_ctx", bottom: "starts", fmt: tok },
    gather: { label: "読む・探すだけの手", top: "gather", bottom: "cost", scale: 100, fmt: pct },
    run: { label: "決まった実行の手", top: "run", bottom: "cost", scale: 100, fmt: pct },
    small: { label: "1手ずつの小さい確認", top: "small", bottom: "cost", scale: 100, fmt: pct },
  };
  // Where the money goes. `measure` is what a change is judged by.
  const FINDINGS = [
    { key: "small", measure: "small", what: "小さい確認を1つずつ、4回以上続けた分。1手ごとに会話の全体を読み直します。", how: "互いに関係しない確認は、1回の実行にまとめる" },
    { key: "long", measure: "long", what: "会話が15万トークンを超えたあと、超えた分を1手ごとに読み直した代金です。", how: "話が変わったら新しい会話に移る。続きに要る点だけをまとめて渡す" },
    { key: "start", measure: "start", label: "会話の始めの固定の指示", what: "ルール・スキルの一覧・接続の説明など、どの会話でも最初に読み、持ち続ける分です。", how: "使わないスキルと接続を外す。いつもは要らないルールはスキルに移す" },
    { key: "big", measure: "big", label: "大きな出力の持ち運び", what: "1度に8千トークン以上を読み込み、会話が終わるまで読み直した分です。", how: "長い資料は必要な範囲だけ読む。テストの出力はファイルに残し、末尾だけ読む" },
    { key: "rebuild", measure: "rebuild", what: "時間が空いた・途中でモデルを変えたなどで、覚えていた分を書き直した代金です。", how: "続きは間を空けずに頼む。会話の途中でモデルを変えない" },
    { key: "light", measure: "turn", label: "軽い相談に重いモデル", what: "5手以内で終わった短い会話を、上位のモデルで動かした分です。", how: "短い質問は軽めのモデルで始める" },
  ];
  const STATES = { idea: "案", trying: "試している", kept: "続ける", dropped: "やめた" };
  const VERDICTS = {
    better: { label: "減った", cls: "good" }, worse: { label: "増えた", cls: "bad" }, same: { label: "はっきりした差なし", cls: "" },
    wait: { label: "まだ日数が足りない", cls: "" }, nobase: { label: "比べる前の記録がない", cls: "" },
  };
  function usd(v, digits = 0) { return `$${v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`; }
  function tok(v) { return v >= 1e8 ? `${(v / 1e8).toFixed(1)}億` : v >= 1e4 ? `${(v / 1e4).toFixed(1)}万` : Math.round(v).toLocaleString("ja-JP"); }
  function pct(v) { return `${v.toFixed(1)}%`; }

  // Only complete days: today is still running, so it would always look cheaper.
  const range = (n, back = 0) => { const to = date.addDays(date.today(), -1 - n * back); return { from: date.addDays(to, 1 - n), to }; };
  const inside = (r, { from, to }, ai) => r.d >= from && r.d <= to && (!ai || r.ai === ai);
  const sum = (rows) => rows.reduce((a, r) => { for (const [k, v] of Object.entries(r)) if (typeof v === "number") a[k] = (a[k] || 0) + v; return a; }, {});
  const ratio = (t, key) => { const m = MEASURES[key]; return t[m.bottom] ? (t[m.top] || 0) / t[m.bottom] * (m.scale || 1) : null; };

  // cost = turns x steps per turn x cost per step, so the change splits exactly into three parts (log shares).
  function why(now, prev) {
    if (!now.turns || !prev.turns || !now.cost || !prev.cost) return null;
    const diff = now.cost - prev.cost, whole = Math.log(now.cost / prev.cost);
    const part = (a, b) => Math.abs(whole) < 1e-6 ? 0 : diff * Math.log(a / b) / whole;
    return { diff, parts: [
      { label: "頼んだ回数", value: part(now.turns, prev.turns), was: `${prev.turns}往復`, is: `${now.turns}往復` },
      { label: "1往復の手数", value: part(now.calls / now.turns, prev.calls / prev.turns), was: MEASURES.steps.fmt(prev.calls / prev.turns), is: MEASURES.steps.fmt(now.calls / now.turns) },
      { label: "1手の重さ（量とモデル）", value: part(now.cost / now.calls, prev.cost / prev.calls), was: usd(prev.cost / prev.calls, 3), is: usd(now.cost / now.calls, 3) },
    ] };
  }
  function group(rows, key, fields) {
    const out = new Map();
    for (const r of rows) { const o = out.get(r[key]) || { name: r[key] }; for (const f of fields) o[f] = (o[f] || 0) + (r[f] || 0); out.set(r[key], o); }
    return [...out.values()].sort((a, b) => b.cost - a.cost);
  }
  const model = (m) => m.replace(/^claude-/, "").replace(/-(\d)-(\d)$/, " $1.$2");
  return { MEASURES, FINDINGS, STATES, VERDICTS, usd, tok, pct, range, inside, sum, ratio, why, group, model };
})();
