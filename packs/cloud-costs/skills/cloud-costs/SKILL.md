---
name: cloud-costs
description: 「クラウド運用室」パックの環境を登録し、費用・稼働・エラー・リソース・配備を調べて相談に答える。固定費・AI の代金・利用量・変更案・決めたことも直す。「クラウドの環境を登録して」「環境を比較して」「クラウドの費用を更新して」「監視ダッシュボードで異常を調べて」「クラウドの費用を下げる案を出して」「固定費に〇〇を足して」「決めたことに残して」などで使う。
---

# クラウド運用室

クラウドの設定は変更しない。読むだけの操作で調べ、設定変更・配備は別の依頼として扱う。契約 ID・鍵・ログの本文は、返事や外への依頼に書かない。

記録は `data/pack-store/cloud-costs.json`（256KB まで）。書く前に変える内容を表で見せて了承を得る。直前に読み直し、ほかの項目を残して保存し、JSON として読めるか確かめる。保存後は画面を開き直すと出る。

## 環境を登録する

Azure CLI でログイン済みの PC で使う。`az login` が要るときは本人に頼む。

1. `python3 tools/tasks.py cloud subscriptions` で契約の候補を出し、どれを見るか聞く。
2. `python3 tools/tasks.py cloud groups <契約ID>` で、グループごとのアプリ・ジョブ・ログ・外形監視の名前を調べる。
3. 環境ごとに登録する内容を表で見せる。アプリの役割、GitHub のリポジトリ、部品のつながりは、分からなければ聞く。確かめていないつながりは登録しない。
4. 了承を得て保存し、`python3 tools/tasks.py cloud operations <環境ID>` で読めるか確かめる。`setup` は設定の不足、`auth` は権限、`cli` は Azure CLI が見つからない状態。

```json
{
  "v": 1, "updated": "2026-01-15", "fx": 150, "budget_month": 12000,
  "azure": {"subscription": "00000000-0000-0000-0000-000000000000", "other_groups": "shared"},
  "envs": [
    {"id": "prod", "label": "本番", "rg": "shop-prod-rg",
     "apps": [{"name": "shop-api", "title": "注文 API", "repo": "example/shop", "workflow": "deploy.yml", "slow_ms": 2000}],
     "job": "shop-backup", "job_title": "バックアップ", "job_max_hours": 26,
     "workspace": "shop-log", "legacy_logs": false, "http_logs": false, "sample_logs": false,
     "insights": "shop-insights", "probe_url": "https://shop.example.com/healthz",
     "nodes": [
       {"id": "web", "lane": 0, "name": "ショップ画面", "symbol": "screen", "role": "注文を受ける", "links": ["api"]},
       {"id": "api", "lane": 1, "name": "注文 API", "symbol": "api", "role": "在庫を確かめる", "app": "shop-api", "service": "Container Apps", "links": ["db"]},
       {"id": "db", "lane": 2, "name": "注文 DB", "symbol": "db", "role": "注文を保存する", "service": "Azure Database for PostgreSQL"}]},
    {"id": "shared", "label": "共通", "kind": "shared", "rgs": ["shop-common-rg"]}
  ],
  "months": {}
}
```

- 環境の `id` は英小文字で始まる英数字とハイフン（24字まで）。`shared` は環境に含めないグループ用。契約が環境ごとに違うときは、環境に `subscription` を書く。
- `other_groups`: 登録していないグループの費用を「共通」に足すなら `shared`、除くなら `ignore`。
- `legacy_logs`: ログの表の名前が `_CL` で終わるなら true。`http_logs`: `ContainerAppHTTPLogs` を保存しているとき true。`sample_logs`: アプリが `event=http_request_sample status=504 reason=timeout` の形で書いているとき true。
- `slow_ms`: 1分平均がこれ以上なら要確認にする。環境かアプリに書く。`record`: 配備の記録を残す GitHub の成果物の名前（任意）。
- `nodes` の `id` は英小文字だけ（16字まで）。`db`（データベース）・`keys`（ストレージ）・`kv`（Key Vault）・`job`（定期ジョブ）・`monitor`（監視）は、この id にすると状態も表示する。`symbol` は screen / phone / api / job / db / key / ai / monitor。`lane` は 0 利用者・1 処理・2 保存と連携。`links` は、その部品が使う相手（別の列の部品につなぐと線が出る）。
- 対象は Azure Container Apps・ジョブ・PostgreSQL・ストレージ・Key Vault。費用は日本円の契約だけを集計できる。

## 稼働と異常を調べる

`python3 tools/tasks.py cloud operations <環境ID>` と `cloud errors <環境ID>` の結果を使う（5分間は同じ結果を返す）。

- 取得時刻と対象期間を先に確かめる。`error` のある項目と10分より古い値は、現状の判断に使わない。未取得を正常や0件と書かない。
- `requests:<アプリ>` の `hourly` は直近24時間を古い順に1時間ずつ。`null` は未計測。
- `probes` の `level` は action＝要対応、watch＝要観察、info＝参考。`singleTimeout` と `rolloutTimeout` は要観察の内訳なので二重に数えない。
- 時刻の重なりだけで原因を断定しない。事実・推定・次に確かめることを分けて返す。計測値とログの件数は足さない。

## 費用

- 税前の実額は、画面を開いている間に毎日自動で `months` に入る（10時以降に前日分まで）。`through` が集計日。手で書き換えない。
- 固定費 `fixed`: `{"id":"domain","name":"ドメイン","vendor":"","cycle":"year","amount":2400,"currency":"JPY","status":"active","note":"","verify":false}`。cycle は month / year / once、status は active / planned / free。
- AI の代金 `months.<月>.ai`: `{"through":"2026-01-14","rows":[{"date":"2026-01-14","env":"prod","kind":"paid","op":"chat","calls":12,"usd":0.2}],"note":""}`。AI の会社の利用明細から、日・環境・用途ごとに合計して入れる。名前は `ai_labels` の `ops`・`kinds` に書く。
- 利用量 `months.<月>.usage`: `{"through":"2026-01-14","now":{"orders_day":320},"rows":[{"date":"2026-01-14","env":"prod","orders":280}]}`。表示する項目は `usage_metrics` の `[{"key":"orders","label":"注文","unit":"件","how":"sum"}]`（how は sum / max）。
- 棚卸し `inventory`: `{"current":{"date":"2026-01-15","items":["shop-prod-rg/Microsoft.App/containerApps/shop-api"]},"previous":null}`。`cloud groups` の `resources` を入れ、前の `current` を `previous` に移す。

## 相談・改善

現状維持も含めて選択肢を出し、効果・月額差・リスク・検証手順を示す。採るか決めるのは本人。残すよう頼まれたときだけ記録する。

- 変更案 `scenarios`: `{"id":"night","title":"検証環境を夜間に止める","delta_yen_month":-780,"effect":"","risk":"","status":"idea"}`。status は idea / later / chosen / rejected。
- 目安 `triggers`: `{"id":"orders","metric":"orders_day","value":500,"unit":"件/日","title":"","action":"","status":"watch"}`。`metric` は利用量の `now` の名前。
- 決めたこと `decisions`: `{"id":"db","date":"2026-01-15","title":"","decision":"","why":"","revisit":"","status":"active"}`。
- レビュー `reviews.<環境ID>`: `{"date":"","period":"","summary":"","items":[{"topic":"api","title":"","level":"優先","fact":"","action":"","label":"","value":"","caption":""}]}`。topic は api / monitor / cost / worker / restore。`label`・`value`・`caption` は上に大きく出す3件までに付ける。
