/* 資料の撮影用の表示: URL に ?shot=<資料のパス> を付けて開くと、資料の本文だけを全部の高さで出す。
 * tasks.py doc shot（tools/doc_shot.py）が、画面を出さない Chrome で開いて撮る。AI が仕上げた資料の見た目を自分で確かめるため。
 * 描き終わったら <meta name="doc-shot"> に高さと見つかった問題（図の描画の失敗・読めない画像）を書く。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */

(() => {
  const path = new URLSearchParams(location.search).get("shot");
  if (!path) return;
  document.documentElement.classList.add("doc-shot");
  const done = (info) => {
    const m = document.createElement("meta"); m.name = "doc-shot"; m.content = JSON.stringify(info);
    document.head.appendChild(m); document.title = "doc-shot:" + info.height;
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.addEventListener("load", async () => {
    try {
      for (let i = 0; i < 100 && typeof openDoc !== "function"; i++) await wait(100);
      await openDoc(path, { push: false });
      const body = () => document.querySelector("#drawer .md-body, #drawer .drawio-view, #drawer .mdoc-main");
      // 埋め込みの draw.io・画像・HTML の枠が描き終わるまで待つ（最大 15 秒）
      for (let i = 0; i < 150; i++) {
        const b = body();
        const busy = !b || b.querySelector(".md-embed-dw > .sub, .drawio-view > .sub")
          || [...b.querySelectorAll("img")].some((im) => !im.complete);
        if (!busy) break;
        await wait(100);
      }
      await document.fonts?.ready; await wait(600);
      const b = body(), problems = [];
      if (!b) problems.push("資料を開けませんでした");
      b?.querySelectorAll(".mermaid-err").forEach((e) => problems.push("Mermaid の図を描けません: " + (e.dataset.src || e.textContent || "").trim().split("\n")[0].slice(0, 80)));
      b?.querySelectorAll(".readonly-note").forEach((e) => problems.push(e.textContent.trim().slice(0, 120)));
      b?.querySelectorAll("img").forEach((im) => { if (!im.naturalWidth) problems.push("画像を読めません: " + (im.getAttribute("alt") || im.getAttribute("src"))); else if (!im.getBoundingClientRect().width) problems.push("画像の幅が 0: " + (im.getAttribute("alt") || im.getAttribute("src"))); });
      let word = null;
      if (b && new URLSearchParams(location.search).has("word")) {   // tasks.py doc word: save the Word file instead of a picture
        try { word = await docWordSave(new URLSearchParams(location.search).get("word") === "overwrite"); }
        catch (e) { problems.push("Word を作れませんでした: " + (e?.message || e)); }
      }
      const d = document.getElementById("drawer");
      done({ height: Math.ceil(d ? d.scrollHeight : document.body.scrollHeight), problems, word });
    } catch (e) {
      done({ height: 0, problems: ["資料を開けませんでした: " + (e?.message || e)] });
    }
  });
})();
