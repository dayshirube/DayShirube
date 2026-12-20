// Keep folder assignments local to this browser, independent of the shared bookmark list.
function browserBookmarks({root,key,button,session,drawIcons,workEnabled}) {
  const storage=key+":folders";
  let folder="", settings=false, visible=localStorage.getItem(key+":bar")!=="0";
  function read() {
    try {
      const data=JSON.parse(localStorage.getItem(storage));
      if (Array.isArray(data)) return data.filter(x=>typeof x?.name==="string" && Array.isArray(x.urls));
    } catch {}
    return [];
  }
  const sites=()=>WEBLIB.bookmarks.filter(x=>chatWebUrl(x.url));
  function render() {
    const box=root()?.querySelector(".wb-bookmarks");
    if (!box) return;
    const folders=read(), selected=folders.find(x=>x.name===folder);
    const used=new Set(folders.flatMap(x=>x.urls));
    const list=sites().filter(x=>selected ? selected.urls.includes(x.url) : !used.has(x.url));
    const links=list.map(x=>`<button type="button" class="btn sm" data-wb="visit" data-value="${esc(x.url)}" title="${esc(x.url)}">${esc(x.title||webLibHost(x.url))}</button>`).join("");
    const foldersHtml=folders.map(x=>`<button class="btn sm" data-wb="folder" data-value="${esc(x.name)}">${I.folder}${esc(x.name)}</button>`).join("");
    const manage=selected ? button("edit-folder",tr("編集"))+button("delete-folder",tr("解除")) :
      button("edit-folder",tr("＋ フォルダ"));
    root().querySelector("[data-wb=settings]")?.setAttribute("aria-expanded",String(settings));
    box.innerHTML=(settings ? `<div class="wb-bar wb-settings">
      ${session.canReopen()?button("reopen",tr("閉じたタブを開く")):""}
      ${button("bar",visible?tr("バーを隠す"):tr("ブックマークバーを表示"))}
      ${button("toggle",workEnabled()?tr("仕事連携をオフ"):tr("仕事連携をオン"))}
      ${button("remember",session.remember()?tr("次回のタブ復元をオフ"):tr("次回のタブ復元をオン"))}
      <label class="wb-weather">${tr("背景の天候")}<select>
        <option value="auto">${tr("自動")}</option>
        <option value="live">${tr("実際の天気")}</option>
        <option value="cloudy">${tr("曇り")}</option>
        <option value="clear">${tr("晴れ")}</option>
        <option value="rain">${tr("雨")}</option>
        <option value="fog">${tr("霧")}</option>
        <option value="snow">${tr("雪")}</option>
      </select></label>
      ${button("keys",tr("ショートカット"))}
      <form class="wb-station" hidden>
        <label>${tr("観測地点")}<select><option value="">${tr("近くの空港を選択")}</option></select></label>
        <span class="wb-custom-station" hidden>
          <input aria-label="${tr("空港コード（英字4文字）")}" placeholder="KJFK" maxlength="4" pattern="[a-zA-Z]{4}" autocomplete="off">
          <button type="submit" class="btn sm">${tr("適用する")}</button>
        </span>
        <span>${tr("自動選択では許可後に端末内で近くの空港を探します。NOAAに空港コード、予報を開くとMET Norwayに空港の座標、気象庁に国内の予報区域を送ります。")}</span>
      </form></div>`:"") +
      (visible ? `<div class="wb-bar"><div class="wb-book-list">${selected?
        button("folder","‹ "+selected.name):foldersHtml}${links || (!selected && !folders.length ? `<small>${tr("☆でここに追加")}</small>`:"")}</div>${manage}</div>`:"");
    if (settings) browserObservations.settings(box);
    drawIcons();
  }
  async function handle(a,id) {
    if (a==="settings") settings=!settings;
    if (a==="bar") {
      visible=!visible; settings=false;
      localStorage.setItem(key+":bar",visible?"1":"0");
    }
    if (a==="keys") {
      await DSUI.dialog({title:tr("ショートカット"),body:tr("⌘ または Ctrl と組み合わせます。T 新規タブ、W 閉じる、Shift＋T 復元、L アドレス、D ブックマーク、R 再読み込み、1〜8 番号で移動、9 最後、Shift＋B バーの切り替え。Ctrl＋Tab で次、Ctrl＋Shift＋Tab で前のタブへ。Web版ではブラウザ側の操作が優先される場合があります。"),fields:[],ok:tr("閉じる")});
    }
    if (a==="folder") folder=id;
    const folders=read(), selected=folders.find(x=>x.name===folder);
    if (a==="delete-folder" && selected) {
      if (!await DSUI.confirm(tr("フォルダを解除しますか？ ブックマークは残ります。"))) return;
      localStorage.setItem(storage,JSON.stringify(folders.filter(x=>x!==selected)));
      folder="";
    }
    if (a==="edit-folder") {
      const items=sites();
      await DSUI.dialog({title:selected?tr("フォルダを編集"):tr("フォルダを作成"),ok:tr("保存"),
        fields:[{name:"folder",label:tr("フォルダ名"),value:selected?.name||"",required:true},
          {name:"urls",type:"checks",label:tr("ブックマーク"),value:selected?.urls||[],
            hint:tr("選んだサイトをこのフォルダに移します。分類はこの端末に保存します。"),
            options:items.map(x=>({label:(x.title || webLibHost(x.url))+" · "+webLibHost(x.url),value:x.url}))}],
        onSave:v=>{
          const name=v.folder.trim();
          if (!name || folders.some(x=>x!==selected && x.name===name)) throw Error(tr("別のフォルダ名を入力してください"));
          const urls=v.urls||[];
          const next=folders.map(x=>x===selected?{name,urls}:{name:x.name,urls:x.urls.filter(u=>!urls.includes(u))});
          if (!selected) next.push({name,urls});
          localStorage.setItem(storage,JSON.stringify(next));
          folder=name;
        }});
    }
    render();
  }
  return {render,handle,collapse:()=>{settings=false;}};
}
