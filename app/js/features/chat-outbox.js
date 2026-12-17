/* Keep messages the user has queued across reloads of this browser tab. */
"use strict";

const chatOutbox = (() => {
  // The main screen and the optional columns share sessionStorage.
  const ownerKey = "focus-chat-outbox:" + D.root + ":" +
    (window.frameElement?.dataset.columnIndex || (window === window.top ? "main" : "panel"));
  let db;

  function open() {
    return db ||= new Promise((resolve, reject) => {
      const request = indexedDB.open("dayshirube-chat-outbox", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("messages", { keyPath: "id" }).createIndex("owner", "owner");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { db = null; throw error; });
  }

  function read() {
    const owner = sessionStorage.getItem(ownerKey);
    if (!owner) return Promise.resolve([]);
    return open().then(database => new Promise((resolve, reject) => {
      const request = database.transaction("messages").objectStore("messages").index("owner").getAll(owner);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));
  }

  async function save(run, queue = run.queue, dispatching = false) {
    if (!queue?.length && !run.outboxId) return;
    let owner = sessionStorage.getItem(ownerKey);
    if (!owner) { owner = aiRequestId(); sessionStorage.setItem(ownerKey, owner); }
    const id = run.outboxId ||= aiRequestId();
    const record = { id, owner, job: run.job, sid: run.sid, draftSlot: run.draftSlot, queue: queue?.slice(), dispatching };
    const database = await open();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction("messages", "readwrite"), store = transaction.objectStore("messages");
      let saved = true;
      if (dispatching) {
        const request = store.get(id);
        request.onsuccess = () => {
          saved = !!request.result && !request.result.dispatching;
          if (saved) store.put(record);
        };
      } else if (record.queue?.length) store.put(record);
      else store.delete(id);
      transaction.oncomplete = () => resolve(saved);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  return { read, save };
})();

function chatQueueSave(run) {
  return chatOutbox.save(run).catch(() => toast(tr("送信待ちを保存できませんでした。"), "err"));
}

async function chatRecoverOutbox() {
  if (CH.restored) return;
  await loadChat(true);
  if (!CH.restored) setTimeout(chatRecoverOutbox, 2000);
}

function chatQueueDraft(run, queue) {
  const pane = CH.panes.find(p => run.sid ? p.cur === run.sid : !p.cur && p.draftSlot === run.draftSlot);
  const key = run.sid || run.draftSlot || "__new";
  const draft = [pane?.draft ?? CH.drafts[key], ...queue.map(item => item.text)].filter(Boolean).join("\n\n");
  const imgs = [...(pane?.imgs || CHAT_IMGS[key] || []), ...queue.flatMap(item => item.imgs)];
  const restored = { cur: run.sid, draftSlot: run.draftSlot, draft, imgs, files: pane?.files || CHAT_FILES[key] || [] };
  if (pane) { pane.draft = draft; pane.imgs = imgs; }
  chatStash(restored);
  if (chatVisible()) render(false);
  toast(tr("送信待ちの文は、その会話の入力欄に戻しました"));
}

async function chatRestoreQueue(record) {
  const run = { job: record.job, outboxId: record.id, sid: record.sid, draftSlot: record.draftSlot, queue: record.queue };
  if (!record.dispatching && !record.job.startsWith("pending:")) {
    try {
      const result = await chatJobStatus(run.job, Number.MAX_SAFE_INTEGER);
      run.sid ||= result.session;
      const pane = CH.panes.find(p => p.cur && p.cur === run.sid);
      run.msgs = pane?.msgs || [];
      if (result.done) return chatFlushQueue(run);
      chatTrackRun(run.job, { ...run, since: 0, replay: true, started: Date.now(), phase: "think" });
      return;
    } catch (error) {
      if (!chatJobUnavailable(error)) {
        setTimeout(() => chatRestoreQueue(record).catch(() => {}), 2000);
        return;
      }
    }
  }
  chatQueueDraft(run, record.queue);
  await chatOutbox.save(run, []);
}
