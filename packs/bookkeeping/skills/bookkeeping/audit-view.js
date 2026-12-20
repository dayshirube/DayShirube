// All ledger strings are text nodes. The catalog is embedded for offline file:// viewing.
(() => {
  const find = s => document.querySelector(s);
  const tables = JSON.parse(find("#tables").textContent);
  const buttons = document.querySelectorAll("[data-table]");
  const norm = x => x.normalize("NFKC").toLowerCase().replace(/(\d),(?=\d)/g,"$1");
  const types = new Map([["asset","資産"],["liability","負債"],["equity","資本"],["revenue","収益"],["expense","費用"]]);
  const trial = tables.find(t=>t.name==="試算表");
  const col = trial.header.indexOf("種別");
  for (const row of trial.rows) if (types.has(row[col])) row[col] = types.get(row[col]);
  let current, matches, start;
  const size = 50;
  function render() {
    const body = find("tbody");
    body.replaceChildren();
    for (const row of matches.slice(start,start+size)) {
      const tr = body.insertRow();
      row.forEach((value,i) => {
        const td = tr.insertCell();
        if (/^-?\d+$/.test(value) && /円$|借方$|貸方$/.test(current.header[i])) {
          td.className = "num";
          td.textContent = BigInt(value).toLocaleString("ja-JP");
        } else td.textContent = value;
      });
    }
    find(".scroll").scrollTo(0,0);
    find("#count").textContent = matches.length ? (start+1)+"–"+Math.min(matches.length,start+size)+" / "+matches.length+" 行" : "該当する行はありません";
    find("#prev").disabled = start===0;
    find("#next").disabled = start+size>=matches.length;
  }
  function search() {
    start = 0;
    const terms = norm(find("#find").value).trim().split(/\s+/).filter(Boolean);
    matches = terms.length ? current.rows.filter(row => {
      const text = norm(row.join(" "));
      return terms.every(t => text.includes(t));
    }) : current.rows;
    render();
  }
  function select(i) {
    current = tables[i];
    buttons.forEach((b,j)=>b.setAttribute("aria-pressed",String(i===j)));
    find("#title").textContent = current.name;
    find("#note").textContent = current.note;
    find("#csv").href = "./"+encodeURIComponent(current.name)+".csv";
    find("table").classList.toggle("policy",current.name==="事務処理規程");
    const head = find("thead");
    head.replaceChildren();
    const row = head.insertRow();
    for (const name of current.header) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = name;
      row.appendChild(th);
    }
    find("#find").value = "";
    search();
  }
  buttons.forEach((b,i)=>b.onclick=()=>select(i));
  find("#find").oninput = search;
  find("#prev").onclick = ()=>{start-=size;render();};
  find("#next").onclick = ()=>{start+=size;render();};
  select(0);
})();
