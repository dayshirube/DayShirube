// Trusted workspace extension. No network access or writes to either store.
(() => {
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const validMonth = key => typeof key === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(key);

  function summarize(data, month) {
    if (data == null) return {state:'empty'};
    if (data.v !== 1 || !validMonth(month) || !data.months ||
        typeof data.months !== 'object' || Array.isArray(data.months)) return {state:'invalid'};
    const entry = data.months[month];
    if (!entry) return {state:'empty'};
    const last = new Date(+month.slice(0,4),+month.slice(5),0).getDate();
    const through = s => typeof s === 'string' && s.slice(0,7) === month &&
      /^\d{4}-\d\d-\d\d$/.test(s) && +s.slice(8) >= 1 && +s.slice(8) <= last ? s : null;
    const fx = finite(data.fx) && data.fx > 0 ? data.fx : null;
    const sum = (rows,field) => Array.isArray(rows) && rows.length &&
      rows.every(r => finite(r?.[field])) ? rows.reduce((n,r)=>n+r[field],0) : null;
    const azure = sum(entry.services,'yen');
    const usd = sum(entry.ai?.rows,'usd');
    const azureDate = through(entry.through), aiDate = through(entry.ai?.through);
    const ai = usd != null && fx ? usd*fx : null;
    const active = Array.isArray(data.fixed) ? data.fixed.filter(f =>
      f?.status === 'active' && ['year','month'].includes(f.cycle)) : null;
    const fixed = active && active.every(f => finite(f.amount) &&
      (f.currency === 'JPY' || (f.currency === 'USD' && fx))) ?
      active.reduce((n,f) => n + f.amount * (f.currency === 'USD' ? fx : 1) /
        (f.cycle === 'year' ? 12 : 1),0) : null;
    return {state:'ok',month,azure:azureDate ? azure : null,azureDate,
      ai:aiDate ? ai : null,aiDate,fx,fixed,unverified:!!active?.some(f=>f.verify)};
  }

  if (typeof module !== 'undefined') { module.exports = summarize; return; }

  // Only the opted-in local pair. Never accept a pack id, path or action from a frame.
  const allowed = () => {
    const packs = Bridge.data.packs || [];
    const target = packs.find(p=>p.id==='management-analysis');
    return target?.enabled && target.version==='0.5.0' && !target.permissions?.length &&
      packs.some(p=>p.id==='cloud-costs' && p.enabled && !p.error);
  };
  addEventListener('message', async event => {
    if (event.data?.type !== 'management.cloud.month.v1' || !validMonth(event.data.month)) return;
    const port = event.ports[0];
    const frame = document.querySelector('iframe[data-pack-frame="management-analysis"][data-pack-route="management-analysis"]');
    if (!port || !frame || event.source !== frame.contentWindow || event.origin !== 'null') return;
    try {
      if (!allowed()) return port.postMessage({state:'disabled'});
      const {value} = await Bridge.api('/api/pack-store',{id:'cloud-costs',action:'get'});
      if (frame.isConnected && allowed()) port.postMessage(summarize(value,event.data.month));
    } catch {
      port.postMessage({state:'error'});
    } finally { port.close(); }
  });
})();
