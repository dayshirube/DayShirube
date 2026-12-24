# エネルギーマップ

エネルギーがどこから来て、どこでつくられ、何に使われているかを、国や国際機関の公開データの図と地図で調べられます。

![日本に入ったエネルギーが、電気や燃料になって使われるまでの流れの図](docs/energy.png)

## できること

| タブ | 中身 |
|---|---|
| エネルギーの流れ | 輸入・国内産出から、発電や燃料を経て、工場・家庭・運輸で使うまで。日本は1990年度から、ほかの国は2000年から |
| 町のエネルギー | 1,741市区町村の再エネの設備と、つくる電気の目安。大きな発電所の場所と、2019年からの変化。風の強さと風力発電所を重ねた「風の地図」と、建物に置ける太陽光の量の「屋根の地図」 |
| 日本と世界 | 国ごとの発電の内訳、再エネの割合、電気のCO₂、電気の輸出入。2000年からの変化 |
| 電気の地図 | 電気の卸価格（直近13か月・30分ごと）、大きな発電所、地域を結ぶ送電線とこれからの計画 |

![日本とドイツのエネルギーの流れを並べた図](docs/lands.png)

![市区町村を再エネの自給率で塗り分けた地図](docs/town.png)

![能代市の発電所の場所と、出力の大きい順の一覧](docs/noshiro.png)

![風の強さに風力発電所を重ねた地図と、風が強いのに発電所がない町の順位](docs/wind.png)

![建物に置ける太陽光の量を塗り分けた地図と、戸建ての屋根の設置ずみの割合](docs/roof.png)

![世界の国の電気を日本と比べる画面](docs/world.png)

![地域ごとの卸価格の地図と、時刻ごとのグラフ](docs/power.png)

## はじめに

パックを入れたら、チャットで **「エネルギーマップのデータを取り込んで」** と頼んでください。AI が公開データをこの PC に取り込みます。「エネルギーの流れ」は、配布元に負担をかけないよう間を空けて読むため6分ほど、ほかは合わせて数分です。

取り込みは頼んだときだけ行います。「電気の地図」の発電所と送電線は、取り込みの前から見られます。

## データの出典

画面例は撮影時点のデータを DayShirube が集計し、下の出典に基づいて作図したものです。提供元が作成・保証した図ではありません。日本の地域図は国土交通省「国土数値情報（行政区域データ・2021年）」をスマートニュース メディア研究所が軽量化したものから境界を簡略化しました。測量や位置の特定には使えません。

| 画面例 | 図や地図に使った資料と加工内容 |
|---|---|
| 日本の流れ | 資源エネルギー庁の総合エネルギー統計を年度別に集計 |
| 2か国の比較 | 国連 UNdata のエネルギー収支、Ember の発電量、世界銀行の人口をもとに算出 |
| 町の自給率・能代市 | 資源エネルギー庁の設備情報、環境省の電力使用量、総務省の世帯数を集計。発電所の位置は Geolonia 住所データによる概算 |
| 風の地図（全国・秋田県） | 環境省 REPOS の陸上の風況を集計し、上記の設備情報から風力発電所を重ねて表示 |
| 屋根の地図（全国・横浜市） | 環境省 REPOS の建物系太陽光の見込みを集計し、上記の設備情報と比較 |
| 日本と世界 | Ember の発電統計を集計し、Natural Earth の世界地図に表示 |
| 地域別の卸価格 | 日本卸電力取引所（JEPX）のスポット市場の約定価格を集計し、地域ごとにまとめた境界で色分け |

| 使う所 | 出典 | 条件 |
|---|---|---|
| 日本のエネルギーの流れ | [総合エネルギー統計（資源エネルギー庁・e-Stat）](https://www.e-stat.go.jp/stat-search/files?toukei=00551010) | 出典と加工の記載 |
| ほかの国のエネルギーの流れ | [国連 Energy Balances（UNdata）](https://data.un.org/) | [UNdata 利用条件](https://data.un.org/Host.aspx?Content=UNdataUse) |
| 国ごとの電気 | [Ember Yearly Electricity Data](https://ember-energy.org/data/yearly-electricity-data/) | CC BY 4.0 |
| 国の人口 | [世界銀行](https://data.worldbank.org/indicator/SP.POP.TOTL) | CC BY 4.0 |
| 町の再エネの設備・発電所 | [再エネ特措法 情報公表用サイト（資源エネルギー庁）](https://www.fit-portal.go.jp/PublicInfoSummary) | 出典と加工の記載 |
| 町の電気使用量・再エネの見込み | [自治体排出量カルテ（環境省）](https://policies.env.go.jp/policy/roadmap/local_keikaku/kuiki/karte.html) | 出典と加工の記載 |
| 風の強さ | [REPOS 風況マップ（環境省「風況変動データベース」）](https://repos.env.go.jp/web/data/wind_map)。町ごとの平均と、約2km四方の地図に加工してパックに入れています | [公共データ利用規約 1.0](https://repos.env.go.jp/web/help/question)（出典と加工の記載） |
| 屋根の太陽光の余地 | [REPOS 太陽光（建物系）導入ポテンシャル（環境省）](https://repos.env.go.jp/web/data/mounted_data)。町ごとの合計と、約1km四方の地図に加工してパックに入れています | [公共データ利用規約 1.0](https://repos.env.go.jp/web/help/question)（出典と加工の記載） |
| 町の世帯数 | [住民基本台帳に基づく人口（総務省）](https://www.soumu.go.jp/main_sosiki/jichi_gyousei/daityo/jinkou_jinkoudoutai-setaisuu.html) | 出典と加工の記載 |
| 市区町村の境界 | [国土数値情報 行政区域データ（国土交通省）](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-v3_0.html)、[スマートニュース メディア研究所](https://github.com/smartnews-smri/japan-topography)が軽量化したもの | 出典と加工の記載 |
| 発電所の住所の位置 | [Geolonia 住所データ](https://github.com/geolonia/japanese-addresses) | CC BY 4.0 |
| 電気の地図の発電所 | [Global Power Plant Database（World Resources Institute）](https://github.com/wri/global-power-plant-database) | CC BY 4.0 |
| 卸価格 | [日本卸電力取引所（JEPX）](https://www.jepx.jp/) | 出所の明示 |
| 送電線の計画 | [電力広域的運営推進機関（OCCTO）](https://www.occto.or.jp/) | [出典と加工の記載](https://www.occto.or.jp/chosakuken.html) |
| 世界地図 | [Natural Earth](https://www.naturalearthdata.com/) | パブリックドメイン |

- 世界地図の国境は Natural Earth の区分をそのまま使ったもので、領有についての立場を示すものではありません。
- 画面の図やデータをほかで公開するときは、それぞれの出典の条件を確かめてください。

Ember・世界銀行・Geolonia のデータの利用条件は [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) です。資料ごとの条件は [e-Stat](https://www.e-stat.go.jp/terms-of-use)、[再エネ特措法の公表サイト](https://www.fit-portal.go.jp/Terms)、[環境省](https://www.env.go.jp/mail.html)、[国土交通省](https://nlftp.mlit.go.jp/ksj/other/agreement.html) でも確認できます。

## 保存と通信

- 取り込んだデータは、ワークスペースの `data/pack-store/energy-atlas/` に保存します。
- 通信は、取り込みを頼んだときに上の配布元から読むだけです。画面からは通信せず、本人の情報も送りません。
