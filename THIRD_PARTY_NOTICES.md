# 他者の部品とライセンス（Third-Party Notices）

> 最終更新: 2026-12-21

DayShirube 本体は MIT ライセンスです（[LICENSE](LICENSE)）。DayShirube は次の他者の部品を同梱しています。各部品は、それぞれのライセンスに従って配布しています。ライセンス文は表の「ライセンス文」の場所にあります。

DayShirube is licensed under the MIT License. It bundles the third-party software listed below, each distributed under its own license.

## AI 接続カードのアイコン

各アイコンの権利は各社に帰属します。接続先を示すために、公式サイトの画像データを改変せずに表示しています。社外配布に必要な許可の取得状況は未確認です。

| アイコン | 権利者 | 公式サイトの画像 | 利用条件 |
|---|---|---|---|
| `app/brand/claude.png` | Anthropic, PBC | [Claude Code ドキュメントのファビコン](https://code.claude.com/docs/mintlify-assets/_mintlify/favicons/claude-code/pLsy-mRpNksna2sx/_generated/favicon/android-chrome-192x192.png) | [Anthropic Trademark Guidelines](https://www.anthropic.com/legal/trademark-guidelines) |
| `app/brand/codex.png` | OpenAI | [Codex 製品ページのアイコン](https://images.ctfassets.net/kftzwdyauwt9/YgXvGzKvVcDvpJGOFyroe/777616dd860276400c9c955688dce373/codex-app.png.png) | [OpenAI Design Guidelines](https://openai.com/brand/) |
| `app/brand/antigravity.png` | Google LLC | [Antigravity プレス素材のカラーアイコン](https://antigravity.google/assets/image/brand/antigravity-icon__full-color.png) | [Google 製品アイコンのガイドライン](https://about.google/brand-resource-center/brand-elements/#product-icons) |

## 画面のアイコン

`app/js/core/icons.js` の後半（「From Lucide」の印から後）のアイコンは [Lucide](https://lucide.dev)（v1.31.0）の形を写したものです。ISC ライセンス。ライセンス文は `app/vendor/lucide.LICENSE.txt`。

## 旅のしおりの写真

リスボン・京都・ソウルの表紙写真には、それぞれのCreative Commonsライセンスが適用されます。[原作・作者・ライセンス・画像の変更内容](packs/travel-planner/assets/CREDITS.md)

## ボディメイクの人体モデル

MakeHuman の基本形、体型の変形、骨格、骨の重みを CC0 1.0 Universal の素材として同梱しています。[原作と変換内容](app/assets/human/CREDITS.md)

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
| [marked](https://github.com/markedjs/marked) | 18.3.0 | MIT | `app/vendor/marked.LICENSE.txt` |
| [DOMPurify](https://github.com/cure53/DOMPurify) | 3.5.0 | Apache-2.0（MPL-2.0 との選択制。DayShirube は Apache-2.0 を選ぶ） | `app/vendor/dompurify.LICENSE.txt` |
| [Mermaid](https://github.com/mermaid-js/mermaid) | 12.4.0 | MIT | `app/vendor/mermaid.LICENSE.txt` |
| [TOAST UI Editor](https://github.com/nhn/tui.editor) | 3.2.3（配布元の開発終了のため、DayShirube が手を入れて組み立てたもの） | MIT | `app/vendor/toastui-editor.LICENSE.txt`・中の部品は `app/vendor/toastui-editor.DEPENDENCIES.LICENSE.txt` |
| [KaTeX](https://github.com/KaTeX/KaTeX) | 0.19.1 | MIT（数式のフォントは SIL OFL 1.1） | `app/vendor/katex.LICENSE.txt`・`app/vendor/katex-fonts.LICENSE.txt` |
| [highlight.js](https://github.com/highlightjs/highlight.js) | 11.12.0 | BSD-3-Clause | `app/vendor/highlight.LICENSE.txt` |
| [Monaco Editor](https://github.com/microsoft/monaco-editor) | 0.57.0 | MIT | `app/vendor/monaco/LICENSE` |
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
