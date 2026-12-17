// パックをファイル1つ（ZIP）で渡す: 「…」の「ファイルに書き出す」と、マイパックの「ファイルから追加」（tools/pack_bundle.py）
// 取り込んだパックはマイパックに外れた状態で並び、入れるときは今までどおり権限を確かめる。

// 「…」に出す書き出し。ワークスペースのパック（自作・人からもらったもの）だけ。自分用のコード派生は渡せないので出さない
function packBundleAction(p) {
  if (!SERVED || p.official || p.kind === "feature" || p.error || p.based_on?.mode === "code" || packRemixPrivate(p)) return "";
  return `<button type="button" class="pk-action" data-pack-export="${esc(p.id)}">${I.down}${tr("ファイルに書き出す")}</button>`;
}

function packBundleImportButton() {
  if (!SERVED) return "";
  return `<button type="button" class="pk-action pk-get" data-pack-import>${I.file}${tr("ファイルから追加")}</button>`;
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-pack-export]"); if (!b) return;
  b.closest("details")?.removeAttribute("open");
  try {
    const res = await api("/api/pack-bundle", { action: "export", id: b.dataset.packExport });
    const bytes = Uint8Array.from(atob(res.data), (c) => c.charCodeAt(0));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
    a.download = res.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(tr("{0} を書き出しました。Slack やメールで渡せます", { 0: res.name }));
  } catch (ex) {
    toast(tr("書き出せませんでした: {error}", { error: ex.message }), "err");
  }
});

document.addEventListener("click", (e) => {
  if (!e.target.closest?.("[data-pack-import]")) return;
  const input = document.createElement("input");
  input.type = "file"; input.accept = ".zip,application/zip";
  input.addEventListener("change", async () => {
    const f = input.files?.[0]; if (!f) return;
    try {
      const buf = new Uint8Array(await f.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      const res = await api("/api/pack-bundle", { action: "import", data: btoa(bin) });
      D.packs = res.packs; render(false);
      const p = res.packs.find((x) => x.id === res.id);
      toast(tr("「{0}」を追加しました。中身を確かめてから、スイッチで入れてください", { 0: p?.name || res.id }));
    } catch (ex) {
      toast(tr("追加できませんでした: {error}", { error: ex.message }), "err");
    }
  });
  input.click();
});
