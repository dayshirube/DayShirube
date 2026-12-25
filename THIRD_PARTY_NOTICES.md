# 他者の部品とライセンス（Third-Party Notices）

> 最終更新: 2026-12-24

DayShirube 本体は MIT ライセンスです（[LICENSE](LICENSE)）。DayShirube は次の他者の部品を同梱しています。各部品は、それぞれのライセンスに従って配布しています。ライセンス文は表の「ライセンス文」の場所にあります。

DayShirube is licensed under the MIT License. It bundles the third-party software listed below, each distributed under its own license.

## 画面のアイコン

`app/js/core/icons.js` の後半（「From Lucide」の印から後）のアイコンは [Lucide](https://lucide.dev)（v1.31.0）の形を写したものです。ISC ライセンス。ライセンス文は `app/vendor/lucide.LICENSE.txt`。

## パックと画面に同梱しているデータ・写真

どれも DayShirube が加工したものです。提供元がこの加工物を作成・保証しているわけではありません。

| 同梱しているファイル | 出典 | 条件 | 加工 |
|---|---|---|---|
| `moved-packs/energy-atlas/townmap.js`・`moved-packs/energy-atlas/regions.js`（市区町村と地域の境界） | [国土交通省 国土数値情報（行政区域データ・2021年）](https://nlftp.mlit.go.jp/ksj/)を[スマートニュース メディア研究所](https://github.com/smartnews-smri/japan-topography)が軽量化したもの | [国土数値情報の利用規約](https://nlftp.mlit.go.jp/ksj/other/agreement.html)（出典と加工の記載） | 投影、簡略化、地域ごとの結合 |
| `moved-packs/energy-atlas/windmap.js`（風の強さ） | [環境省 REPOS 風況マップ](https://repos.env.go.jp/web/data/wind_map) | [公共データ利用規約 1.0](https://repos.env.go.jp/web/help/question)（出典と加工の記載） | 約2km四方と町ごとに集計 |
| `moved-packs/energy-atlas/roofmap.js`（屋根の太陽光の余地） | [環境省 REPOS 太陽光（建物系）導入ポテンシャル](https://repos.env.go.jp/web/data/mounted_data) | [公共データ利用規約 1.0](https://repos.env.go.jp/web/help/question)（出典と加工の記載） | 約1km四方と町ごとに集計 |
| `moved-packs/energy-atlas/sites.js`（発電所） | [Global Power Plant Database（World Resources Institute）](https://github.com/wri/global-power-plant-database) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 日本の分を抜き出し、投影と地域分け |
| `moved-packs/energy-atlas/worldmap.js`（世界地図） | [Natural Earth](https://www.naturalearthdata.com/) | パブリックドメイン | 投影 |
| `moved-packs/energy-atlas/power.js` の中の送電線の計画 | [電力広域的運営推進機関（OCCTO）](https://www.occto.or.jp/) | [リンク・著作権等](https://www.occto.or.jp/chosakuken.html)（出典と加工の記載） | 公表資料の数値を書き写し |
| `packs/travel-planner/assets/lisbon.webp` | [Lisboa Sunrise - Miradouro das Portas do Sol](https://commons.wikimedia.org/wiki/File:Lisboa_Sunrise_-_Miradouro_das_Portas_do_Sol_%2848659416258%29.jpg) · Theo Crazzolara | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 縮小、WebP に変換 |
| `packs/travel-planner/assets/kyoto.webp` | [Yasaka-dori early morning with street lanterns and the Tower of Yasaka](https://commons.wikimedia.org/wiki/File:Yasaka-dori_early_morning_with_street_lanterns_and_the_Tower_of_Yasaka_%28Hokan-ji_Temple%29,_Kyoto,_Japan.jpg) · © Basile Morin | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | 縮小、WebP に変換（変換後も CC BY-SA 4.0） |
| `packs/travel-planner/assets/seoul.webp` | [경복궁경회루](https://commons.wikimedia.org/wiki/File:%EA%B2%BD%EB%B3%B5%EA%B6%81%EA%B2%BD%ED%9A%8C%EB%A3%A8.jpg) · 신재미 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 縮小、WebP に変換 |
| `app/assets/human/`（人体モデル） | [MakeHuman Team](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data) | [CC0 1.0 Universal](https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/LICENSE.ASSETS.md) | 三角形への分割と数値の圧縮 |
| `packs/wardrobe/assets/`（見本の服と人物） | DayShirube がこのパックのために生成した画像 | 本体と同じ | なし |

### 画面例の出典と加工

- `packs/travel-planner/docs/overview.jpg` は上表の3都市、`album.jpg` は京都とソウル、`plan.jpg` はリスボンの写真を画面の枠に合わせて切り抜き・縮小しました。Basile Morin の京都の写真部分は加工後も [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) です。日程の地図には [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) のデータ（ODbL）を使い、訪問先と経路を重ねています。
- `moved-packs/energy-atlas/docs/` の図は DayShirube が公開資料を集計・加工して作成しました。元の統計ファイルは同梱せず、以下の画面例に集計結果を掲載しています。各資料のURLは [エネルギーマップの出典一覧](moved-packs/energy-atlas/README.md) に記載しています。
  - `energy.png` は資源エネルギー庁「総合エネルギー統計」（[e-Stat](https://www.e-stat.go.jp/terms-of-use)）、`lands.png` は [UNdata](https://data.un.org/Host.aspx?Content=UNdataUse) Energy Balances、[Ember](https://ember-energy.org/data/yearly-electricity-data/)、[世界銀行](https://data.worldbank.org/indicator/SP.POP.TOTL) の値を使用。後二者は [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
  - `world.png` は Ember の統計を上表の Natural Earth の地図に表示。日本の地域図は上表の国土交通省の行政区域データを加工。地区別の価格（`power.png`）は[日本卸電力取引所（JEPX）](https://www.jepx.jp/)の約定価格を使用。
  - `town.png`、`noshiro.png` は資源エネルギー庁、環境省、総務省の公開資料や [Geolonia 住所データ](https://github.com/geolonia/japanese-addresses)（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）を使用。`wind.png`、`wind-akita.png`、`roof.png`、`roof-yokohama.png` は上表の環境省 REPOS の陸上風況・建物系太陽光と設備情報を集計・可視化しました。

## Windows 単体用 ZIP のランタイム

| 部品 | 版 | ライセンス文 |
|---|---|---|
| [CPython（python-build-standalone の Windows 配布物）](https://github.com/astral-sh/python-build-standalone/releases/tag/20261201) | 3.13.18 | `runtime/LICENSE.txt`・`runtime/licenses/` |
| [PyYAML](https://pypi.org/project/PyYAML/6.0.4/) | 6.0.4 | `runtime/Lib/site-packages/pyyaml-6.0.4.dist-info/licenses/LICENSE` |
| [truststore](https://pypi.org/project/truststore/0.10.5/) | 0.10.5 | `runtime/Lib/site-packages/truststore-0.10.5.dist-info/licenses/LICENSE` |
| [Node.js](https://nodejs.org/)（npm 11.21.3 を含む） | 24.24.0 | `runtime/node/LICENSE` |
| [Microsoft Edge WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4370.26) | 1.0.4370.26 | `licenses/WebView2-LICENSE.txt`・`licenses/WebView2-NOTICE.txt` |

Windows のセットアップ EXE は [NSIS](https://nsis.sourceforge.io/License) で作成し、Microsoft の [WebView2 Evergreen ブートストラッパー](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution#online-only-deployment) を同梱します。ブートストラッパーの取得先と SHA-256 は `tools/windows_installer.py` に記録しています。

## 画面のライブラリ（`app/vendor/`。配布 ZIP とアプリの両方）

版と取り寄せ先は [app/vendor/VENDOR.json](app/vendor/VENDOR.json) にあります。

| 部品 | 版 | ライセンス | ライセンス文 |
|---|---|---|---|
| [marked](https://github.com/markedjs/marked) | 18.4.1 | MIT | `app/vendor/marked.LICENSE.txt` |
| [DOMPurify](https://github.com/cure53/DOMPurify) | 3.5.1 | Apache-2.0（MPL-2.0 との選択制。DayShirube は Apache-2.0 を選ぶ） | `app/vendor/dompurify.LICENSE.txt` |
| [Mermaid](https://github.com/mermaid-js/mermaid) | 12.4.1 | MIT | `app/vendor/mermaid.LICENSE.txt` |
| [TOAST UI Editor](https://github.com/nhn/tui.editor) | 3.2.3（配布元の開発終了のため、DayShirube が手を入れて組み立てたもの） | MIT | `app/vendor/toastui-editor.LICENSE.txt`・中の部品は `app/vendor/toastui-editor.DEPENDENCIES.LICENSE.txt` |
| [KaTeX](https://github.com/KaTeX/KaTeX) | 0.19.1 | MIT（数式のフォントは SIL OFL 1.1） | `app/vendor/katex.LICENSE.txt`・`app/vendor/katex-fonts.LICENSE.txt` |
| [highlight.js](https://github.com/highlightjs/highlight.js) | 11.12.0 | BSD-3-Clause | `app/vendor/highlight.LICENSE.txt` |
| [Monaco Editor](https://github.com/microsoft/monaco-editor) | 0.58.0 | MIT | `app/vendor/monaco/LICENSE` |
| [draw.io（ビューア）](https://github.com/jgraph/drawio) | 32.8.3 | Apache-2.0 | `app/vendor/drawio.LICENSE.txt` |
| [pptx-renderer](https://github.com/aiden0z/pptx-renderer) | 1.4.0 | Apache-2.0（中の一部は下の注記） | `app/vendor/pptx-renderer.LICENSE.txt`・`app/vendor/pptx-renderer.NOTICES.md` |
| [JSZip](https://github.com/Stuk/jszip) | 3.10.2 | MIT（GPLv3 との選択制。DayShirube は MIT を選ぶ） | `app/vendor/jszip.LICENSE.txt` |
| [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) | 0.4.1 | Apache-2.0 | `app/vendor/docx-preview.LICENSE.txt` |
| [docx](https://github.com/dolanmiu/docx) | 9.16.2 | MIT | `app/vendor/docx.LICENSE.txt` |
| [Leaflet](https://github.com/Leaflet/Leaflet) | 1.9.4 | BSD-2-Clause | `app/vendor/leaflet.LICENSE.txt` |
| [three.js](https://github.com/mrdoob/three.js/tree/r187) | 0.187.0 | MIT | `app/vendor/three.LICENSE.txt` |
| [xterm.js](https://github.com/xtermjs/xterm.js)（`@xterm/xterm`・`@xterm/addon-fit`） | 6.0.0・0.11.0 | MIT | `app/vendor/xterm.LICENSE.txt`・`app/vendor/xterm-addon-fit.LICENSE.txt` |
| [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator)（`qrcode-generator`） | 2.0.4 | MIT | `app/vendor/qrcode-generator.LICENSE.txt` |

### まとめて取り込まれている部品の注記

- **pptx-renderer** は mtx-decompressor 1.4.2（MPL-2.0）を変更せずに含みます。ライセンス文は `app/vendor/pptx-renderer.mtx-decompressor-MPL-2.0.LICENSE.txt`、ソースは <https://github.com/ChristopherVR/mtx-decompressor/tree/v1.4.2> です。ECMA-376 の図形定義の注記は `app/vendor/pptx-renderer.ECMA-text-copyright-notice.LICENSE.txt` にあります。詳しくは `app/vendor/pptx-renderer.NOTICES.md` を見てください。
- **Mermaid** の `mermaid.min.js` は、公式のソースマップで確認した npm 依存部品を65件（同じ部品の異なる版を含む）収録しています。各部品のライセンス文は `app/vendor/mermaid.DEPENDENCIES.LICENSE.txt` にあります。
  - **elkjs 0.12.0** は、Eclipse Public License 2.0（<https://www.eclipse.org/legal/epl-2.0/>）のもとで配布します。対応するソースは [elkjs 0.12.0 のリリース](https://github.com/kieler/elkjs/releases/tag/0.12.0) から入手できます。
- **draw.io のビューア** は、jgraph の mxGraph（Apache-2.0。draw.io と同じライセンス文）のほかに、pako 2.2.0（MIT AND Zlib）、spin.js 2.0.0・roughjs 4.6.6・regenerator-runtime（MIT）、DOMPurify 3.5.1（Apache-2.0 を選択）を含みます。ライセンス文は `app/vendor/drawio.DEPENDENCIES.LICENSE.txt` にあります。
- 依存のライセンス文は `python3 tools/deps.py bundle-licenses mermaid drawio` で作り直せます。draw.io の版を上げるときは、公開タグのビルド設定と同梱ファイルで依存の版を確かめます。

## Mac のアプリに同梱する Python と Node.js（`DayShirube.app` だけ）

`tools/mac_app.py` が組み立てるときに、ライセンス文をアプリの `Contents/Resources/licenses/` に入れます。

| 部品 | 版 | ライセンス | ライセンス文（アプリの中） |
|---|---|---|---|
| [CPython](https://www.python.org/)（[python-build-standalone](https://github.com/astral-sh/python-build-standalone) の配布物） | 3.13 | PSF License Version 2 ほか（Python-2.0） | `licenses/python/LICENSE.cpython.txt` |
| Python に組み込まれた部品: OpenSSL 3（Apache-2.0）、SQLite（パブリックドメイン）、libffi・expat・mpdecimal（MIT 系）、zlib・zlib-ng・bzip2・liblzma・zstd・libedit・libuuid・ncurses など | 配布物に同じ | それぞれ | `licenses/python/LICENSE.<部品>.txt` |
| [PyYAML](https://github.com/yaml/pyyaml) | 6.0 | MIT | `licenses/pyyaml.LICENSE.txt` |
| [Node.js](https://nodejs.org/)（npm 11.21.3 を含む） | 24.24.0 | MIT ほか（中の部品の条件も同じ文書に記載） | `licenses/nodejs.LICENSE.txt` |

- python-build-standalone 自体のライセンスは MPL-2.0 で、組み立ての道具に適用されます（配布物の中身は上の各ライセンス）。

## 使うときに取り寄せる部品（配布物には入っていません）

| 部品 | 使うとき | ライセンス |
|---|---|---|
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 2.0.4 | 文字起こしで話している人を分ける | Apache-2.0 |
| [pyannote segmentation 3.0](https://huggingface.co/pyannote/segmentation-3.0) | 同上（声の切れ目） | MIT |
| [3D-Speaker CAM++](https://github.com/modelscope/3D-Speaker) | 同上（同じ声かどうか） | Apache-2.0 |
| [Simple Icons](https://github.com/simple-icons/simple-icons) 16.40.0 | 構成図の素材庫にロゴを足す | CC0-1.0（ロゴごとの条件と商標の決まりは別。足すときに表示） |
| [PptxGenJS](https://github.com/gitbrent/PptxGenJS)（`pptxgenjs`）3.12.0 | スライドの書き出し | MIT |
| [sharp](https://github.com/lovell/sharp) 0.35.6 | 同上（画像の変換） | Apache-2.0（一緒に入る libvips は LGPL-3.0-or-later） |
| [Lucide](https://github.com/lucide-icons/lucide)（`lucide-static`）0.577.0 | 同上（アイコン） | ISC |
