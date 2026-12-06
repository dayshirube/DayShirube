# 人体モデルの素材

`makehuman.json` と `makehuman.bin` は MakeHuman Team の基本形、体型の変形、骨格、骨の重みを `tools/human_assets.py` で変換したものです。

- [原作（コミット a8bc2d54）](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data)
- [ライセンス（CC0 1.0 Universal）](https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/LICENSE.ASSETS.md)
- 体・服の下地・目の面を三角形にし、頂点と体型の変形を整数や浮動小数点数で保存しています。骨の重みは頂点ごとに上位4本に絞っています。
