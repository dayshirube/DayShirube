# ワードローブ

[画面の一覧](../personal.md) · [パックの説明](../../../packs/wardrobe/README.md)

「記録」の標準パック。手持ちと購入候補を写真で探し、一着から試着室へ進めます。女性・男性の見本を切り替えると、同じコーデを同じ角度で着比べられます。「自分の服」で全身写真を登録すると、本人の輪郭から体形を推定します。人物を回すと袖の重なりや背中のシルエットが分かります。「写真で仕上げる」は、着た姿を AI が1枚の写真にします（Apple シリコンの Mac）。「コーデ帳」には試した組み合わせを写真付きで保存します。[画面写真と操作手順](../../../packs/wardrobe/README.md)

## 写真で仕上げるの仕組み

| ファイル | 役割 |
|---|---|
| `packs/wardrobe/finish.js` | 画面。1.2秒ごとに `/api/wardrobe/finish` を読み、進み具合を出す |
| `tools/wardrobe_finish.py` | 開始・中止・結果の保存。処理は別のプロセスで動かし、`finish/job.lock` のロックで動作中かを見る（serve が起動し直しても続く） |
| `tools/wardrobe_finish_setup.py` | 一式の取り寄せ。版と SHA-256 を固定し、`~/.cache/dayshirube/wardrobe-finish/` に入れる。途中で切れたら続きから |
| `tools/wardrobe_finish_worker.py` | 専用の Python（3.13）で写真を作る。配布版の同梱の Python は署名の制限で外部のライブラリを読めないため、別に入れる |

- FASHN の人体の切り分け（FASHN Human Parser）は商用で使えない条件なので入れない。平置きの服・マスクなしの設定では結果が使われないため、空の部品に置き換えている。
- Pillow 13.0.0 の [CVE-2026-137940](https://github.com/python-pillow/Pillow/security/advisories/GHSA-rr9w-vmjp-9cg9) への暫定対策として、準備の確認時と写真の作成時に、使わない `PIL.ImageMath` と `PIL._imagingmath` の読み込みを止めている。修正版に更新し、Mac で仕上がりを確認してから制限を外す。
- 部品の版を変えたら `VERSION` を上げ、利用条件と実際の仕上がりを確かめる。
- 場所は `DAYSHIRUBE_WARDROBE_FINISH` で変えられる（試験用）。
