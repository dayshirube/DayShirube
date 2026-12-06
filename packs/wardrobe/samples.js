/* 見本の服は表示用。本人の服を登録する操作とは独立している。 */
window.WardrobeSamples = (() => {
  "use strict";
  const rows = [
    ["work-jacket", "コットンワークジャケット", "outer", "jacket", "#646244", "織部洋品", "街角の服店", "2026-10-08", "洗いのかかった綿。大きなポケットが三つ。"],
    ["oxford", "ブルーのオックスフォードシャツ", "top", "long", "#9baec8", "水辺のシャツ工房", "工房のオンラインストア", "2026-04-12", "少しゆったりしたボタンダウン。"],
    ["pleats", "ツータックトラウザーズ", "bottom", "trousers", "#a18a65", "折目衣料", "駅前のセレクトショップ", "2026-09-19", "腰まわりにゆとりのあるワイドパンツ。"],
    ["cable-knit", "生成りのケーブルニット", "top", "long", "#d7cbb2", "糸の庭", "街角の服店", "2026-11-03", "ローゲージの編み目が見えるクルーネック。"],
    ["indigo", "ストレートデニム", "bottom", "trousers", "#3b424d", "藍のアトリエ", "工房の直営店", "2026-03-21", "濃紺。裾は折らずに履く長さ。"],
    ["loafers", "レザーのペニーローファー", "shoes", "", "#613c36", "路地の靴工房", "街角の靴店", "2026-05-16", "赤みのあるブラウンの革。"],
    ["dress", "チャコールのギャザーワンピース", "dress", "long", "#504e4b", "冬木洋装", "駅前のセレクトショップ", "", "黒に近いグレー。手持ちの靴と合わせたい。"],
    ["breton", "ボーダーのカットソー", "top", "short", "#ded8ca", "海辺衣料", "工房のオンラインストア", "", "生成り地に細いネイビーのボーダー。"],
    ["trench", "コットントレンチコート", "outer", "coat", "#b8a789", "折目衣料", "街角の服店", "", "デニムと合わせたときの丈感を試したい。"]
  ];
  const items = rows.map(([id,name,category,shape,color,brand,store,purchasedOn,note]) => ({
    id, name, category, shape, color, brand, store, purchasedOn, note,
    status:purchasedOn ? "owned" : "wishlist", sampleImage:`assets/${id}.webp`, photo:""
  }));
  const looks = [
    {id:"weekend", name:"週末の街歩き", itemIds:["oxford","pleats","work-jacket","loafers"]},
    {id:"knit-day", name:"ニットとデニムの日", itemIds:["cable-knit","indigo","loafers"]},
    {id:"trench-day", name:"トレンチを試す日", itemIds:["breton","indigo","trench","loafers"]},
    {id:"dress-day", name:"ワンピースと革靴", itemIds:["dress","loafers"]}
  ];
  const models={
    woman:{label:"女性", imagePrefix:"assets/model-woman-", portrait:"assets/portrait-woman.webp"},
    man:{label:"男性", imagePrefix:"assets/model-", portrait:"assets/portrait-man.webp"}
  };
  return {items, looks, models};
})();
