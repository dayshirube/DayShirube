// Private workspace backup. Only sealed chunks and authenticated generation manifests
// belong in the normal DayShirube sync. The key and all restore trees stay local.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync, spawnSync } = require("node:child_process");

const root = fs.realpathSync(process.cwd());
const vault = "data/receipt-backups", local = ".bookkeeping-local";
const recovery = require("./recovery.cjs");
let keyPath;
const originals = ["data/receipts", "data/docs/事業/証憑"];
const register = "data/pack-store/bookkeeping/group-evidence";
const sources = [...originals, register, "data/bookkeeping-intake", "data/pack-store/bookkeeping/group-intake", "data/pack-store/bookkeeping/group-journal",
  "data/pack-store/bookkeeping/group-stripe", "data/pack-store/bookkeeping/group-reconcile", "data/pack-store/bookkeeping/group-settlements",
  "data/pack-store/bookkeeping/group-preopening", "data/pack-store/bookkeeping/group-subscriptions", "data/pack-store/bookkeeping/group-insights", "data/pack-store/bookkeeping/group-outlook", "data/pack-store/bookkeeping/group-seal", "data/pack-store/bookkeeping/group-return", "data/pack-store/bookkeeping.json",
  "data/docs/事業/事務処理規程_帳簿の入力と訂正.md",
  "data/docs/事業/事務処理規程_電子取引データの訂正及び削除の防止.md",
  "data/docs/電子取引データの訂正及び削除の防止に関する事務処理規程.md"];
const block = 8 * 1024 * 1024;
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = (message) => { throw new Error(message); };
let key;

function inspect(file) {
  if (!file || file.split("/").some((x) => !x || x === "." || x === ".." || x.includes("\\"))) fail("不正な相対パス");
  let p = root, st;
  for (const part of file.split("/")) {
    p = path.join(p, part);
    st = fs.lstatSync(p, { throwIfNoEntry: false });
    if (st?.isSymbolicLink()) fail("リンク先は処理できません " + file);
  }
  return st;
}
function mkdir(dir) {
  inspect(dir);
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
}
function publish(file, data) {
  mkdir(path.dirname(file));
  const tmp = local + "/" + crypto.randomUUID() + ".tmp";
  fs.writeFileSync(tmp, data, { mode: 0o600, flag: "wx", flush: true });
  try { fs.linkSync(tmp, file); } finally { fs.unlinkSync(tmp); }
}
function ensurePrivate() {
  if (!fs.existsSync(".git")) return;
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  const privatePaths = [...originals, register, local];
  const tracked = git("ls-files", "-z", "--", ...privatePaths).split("\0").filter(Boolean);
  if (tracked.some((p) => p !== originals[1] + "/.gitignore")) fail("原本・台帳・復元領域が Git の追跡対象です");
  for (const dir of privatePaths) {
    try { git("check-ignore", "--quiet", "--", dir + "/probe"); }
    catch { fail("Git の除外設定が必要です " + dir); }
  }
  if (spawnSync("git", ["check-ignore", "--quiet", "--", vault + "/generations/probe.bin"]).status !== 1 ||
      spawnSync("git", ["check-ignore", "--quiet", "--", vault + "/objects/probe.bin"]).status !== 1)
    fail("暗号化した保存先が Git の対象外です");
}
function encrypt(plain, label, secret = key) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", secret, nonce);
  cipher.setAAD(Buffer.from("bookkeeping/v1/" + label));
  return Buffer.concat([nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}
function decrypt(data, label, secret = key) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", secret, data.subarray(0, 12));
  decipher.setAAD(Buffer.from("bookkeeping/v1/" + label));
  decipher.setAuthTag(data.subarray(-16));
  try { return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]); }
  catch { fail("復元鍵が一致しないか、バックアップが破損しています"); }
}
function read(file) {
  if (!inspect(file)?.isFile()) fail("ファイルが見つかりません " + file);
  return fs.readFileSync(file);
}
function collect() {
  const files = [];
  function walk(name) {
    const st = inspect(name);
    if (!st) return;
    if (st.isDirectory()) {
      for (const f of fs.readdirSync(name)) {
        if (name === "data/bookkeeping-intake" && f === ".lock") continue;
        if ([".DS_Store", ".gitignore"].includes(f) || f.startsWith("._")) continue;
        if (name.startsWith("data/pack-store/") && !f.endsWith(".json")) continue;
        walk(name + "/" + f);
      }
    } else if (st.isFile()) files.push(name);
    else fail("通常ファイル以外は対象外です " + name);
  }
  sources.forEach(walk);
  return files.sort();
}
const isOriginal = (name) => /^data\/bookkeeping-intake\/(objects\/|scans\/|bank\/.*\.rows\.json$)/.test(name) || originals.some((d) => name.startsWith(d + "/"));
const objectPath = (id) => vault + "/objects/" + id + ".bin";
function capture(name, old, save) {
  const fd = fs.openSync(name, "r"), hash = crypto.createHash("sha256"), parts = [];
  try {
    const buffer = Buffer.allocUnsafe(block);
    let n;
    while ((n = fs.readSync(fd, buffer)) > 0) {
      const data = buffer.subarray(0, n);
      hash.update(data);
      if (!save) continue;
      const digest = sha(data), prior = old?.parts[parts.length];
      if (prior?.digest === digest) parts.push(prior);
      else {
        const sealed = encrypt(data, "chunk"), id = sha(sealed);
        publish(objectPath(id), sealed);
        parts.push({ id, digest });
      }
    }
  } finally { fs.closeSync(fd); }
  const digest = hash.digest("hex");
  if (isOriginal(name) && old && old.digest !== digest) fail("保存済みの原本が変わりました " + name);
  return { name, digest, parts };
}
function unpack(entries, dest, secret = key, get = vaultRead, consume) {
  for (const { name, digest, parts } of entries) {
    if (!sources.some((s) => name === s || name.startsWith(s + "/"))) fail("対象外の復元先です");
    const hash = crypto.createHash("sha256");
    let fd;
    if (dest) {
      const file = dest + "/" + name;
      inspect(file);
      mkdir(path.dirname(file));
      fd = fs.openSync(file, "wx", 0o600);
    }
    try {
      for (const part of parts) {
        if (!/^[a-f0-9]{64}$/.test(part.id)) fail("不正な保管番号です");
        const sealed = get("objects/" + part.id + ".bin");
        if (sha(sealed) !== part.id) fail("バックアップの破損 " + name);
        const data = decrypt(sealed, "chunk", secret);
        if (sha(data) !== part.digest) fail("内容の不一致 " + name);
        hash.update(data);
        if (consume) consume(data);
        if (dest) fs.writeFileSync(fd, data);
      }
    } finally { if (dest) fs.closeSync(fd); }
    if (hash.digest("hex") !== digest) fail("復元結果の不一致 " + name);
  }
}
// Compare across months: an audited correction can move, but cannot erase a record.
function guardRegister(previous, names) {
  const current = new Map();
  const inRegister = n => n.startsWith(register + "/") && n.endsWith(".json");
  for (const name of names.filter(inRegister)) {
    for (const item of JSON.parse(read(name)).items) {
      if (!item.id || current.has(item.id)) fail("証憑IDの重複または欠落");
      current.set(item.id, item);
    }
  }
  for (const entry of previous.filter(e => inRegister(e.name))) {
    const chunks = [];
    unpack([entry], null, key, vaultRead, data => chunks.push(data));
    for (const old of JSON.parse(Buffer.concat(chunks)).items) {
      const next = current.get(old.id);
      if (!next || next.file !== old.file || next.sha256 !== old.sha256 ||
          (old.retain_until && (!next.retain_until || next.retain_until < old.retain_until)))
        fail("証憑の削除・差し替え・保存期間の短縮を検出しました " + old.id);
    }
  }
}
// Store a separate random wrapping key in the user's iCloud Drive. It contains
// neither the actual receipt key nor receipt data. Never replace either half.
function recoverKey(op, generation) {
  const drive = path.join(require("node:os").homedir(), "Library/Mobile Documents/com~apple~CloudDocs");
  const dir = path.join(drive, "DayShirube Receipt Recovery");
  if (!fs.lstatSync(drive, { throwIfNoEntry: false })?.isDirectory()) fail("iCloud Drive が見つかりません");
  const file = vault + (recovery.keyId(generation) ? "/recovery-" + recovery.keyId(generation) + ".bin" : "/recovery.bin");
  if (!generation) fail("復元する世代がありません");
  const manifest = read(vault + "/generations/" + generation);
  if (op === "protect" && !inspect(file)) {
    decrypt(manifest, generation, read(keyPath));
    const wrapping = crypto.randomBytes(32);
    const sealed = encrypt(read(keyPath), "recovery", wrapping);
    fs.mkdirSync(dir, { mode: 0o700, recursive: true });
    if (!fs.lstatSync(dir).isDirectory()) fail("復旧先のフォルダを確認してください");
    const target = path.join(dir, sha(sealed) + ".key");
    fs.writeFileSync(target, wrapping, { mode: 0o600, flag: "wx", flush: true });
    publish(file, sealed);
  }
  const wrapped = read(file);
  const part = path.join(dir, sha(wrapped) + ".key");
  if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(part)?.isFile()) fail("復旧用ファイルがありません");
  const recovered = decrypt(wrapped, "recovery", fs.readFileSync(part));
  decrypt(manifest, generation, recovered);
  if (inspect(keyPath)) {
    if (!crypto.timingSafeEqual(read(keyPath), recovered)) fail("ローカルの鍵と復元結果が違います");
    return console.log("別保管した復旧用ファイルで最新世代の復号を確認しました");
  }
  if (op !== "recover") fail("既存の復旧用ファイルから recover で戻してください");
  publish(keyPath, recovered);
  console.log("最新世代の復号を確認し、ローカルの復元鍵を戻しました");
}
const vaultRead = rel => read(vault + "/" + rel);
function restore(entries, secret, get) {
  unpack(entries, null, secret, get);
  const dest = local + "/restore-" + crypto.randomUUID();
  mkdir(local);
  fs.mkdirSync(dest, {mode:0o700});
  try { unpack(entries, dest, secret, get); }
  catch (error) { fs.rmSync(dest, {recursive:true}); throw error; }
  console.log("復元先 " + dest + "（" + entries.length + "ファイル）");
}
function main([op, target, ...extra], quiet = false) {
  const snapshot = op === "snapshot";
  const io = {encrypt, decrypt, publish, read:vaultRead, unpack, restore};
  ensurePrivate();
  if (["offline-lock", "offline-check", "offline-restore"].includes(op)) {
    if (!target || !extra[0] || extra.length > (op === "offline-restore" ? 2 : 1)) fail("保全先と予備鍵を指定してください");
    return recovery.offline(op, target, extra[0], extra[1], io);
  }
  const withPath = ["rotate", "spare", "offline", "recover-spare", "books"].includes(op);
  if (extra.length || (!withPath && (!["snapshot", "init", "save", "verify", "restore", "list", "guard", "filing-guard",
        "protect", "recover", "key-info"].includes(op) || (target && op !== "restore"))) || (withPath && !target))
    fail("backup init | save | verify | list | restore [世代番号] | protect | recover | key-info | spare DIR | rotate DIR | recover-spare FILE | offline DIR");
  const generations = vault + "/generations";
  const ids = inspect(generations) ? fs.readdirSync(generations).filter(s => s.endsWith(".bin")).sort() : [];
  if (!ids.every(recovery.validId)) fail("不正な世代名です");
  keyPath = recovery.localPath(ids.at(-1));
  if (op === "list") return console.log(ids.join("\n") || "保存世代なし");
  if (op === "protect" || op === "recover") return recoverKey(op, ids.at(-1));
  if (op === "recover-spare") {
    const id = ids.at(-1);
    if (!id) fail("復旧対象がありません");
    const spare = recovery.loadSpare(target);
    unpack(JSON.parse(decrypt(vaultRead("generations/" + id), id, spare)), null, spare);
    if (inspect(keyPath)) fail("既存の復旧鍵は上書きできません");
    mkdir(local);
    publish(keyPath, spare);
    return console.log("最新世代の復号を確認して予備鍵から復旧しました");
  }
  if (!inspect(keyPath)) {
    if (op !== "init" || ids.length || inspect(vault)) fail("復元鍵がありません。再発行せず、別保管した鍵を戻してください");
    mkdir(local);
    publish(keyPath, crypto.randomBytes(32));
  }
  if (inspect(keyPath).mode & 0o077) fail("復元鍵の読み取りを所有者のみに制限してください");
  key = read(keyPath);
  if (key.length !== 32) fail("復元鍵の長さが異なります");
  const selected = (["restore","books"].includes(op) && target) || ids.at(-1);
  if (selected && !ids.includes(selected)) fail("指定世代が見つかりません");
  if (!selected && op !== "init") fail("バックアップ世代がありません");
  if (selected) key = recovery.select(ids, key, selected, vaultRead, decrypt);
  const previous = selected ? JSON.parse(decrypt(read(generations + "/" + selected), selected)) : [];
  // A historical read must never capture live files or unpack unrelated private documents.
  if (op === "books") return restore(previous.filter(e => e.name.startsWith("data/pack-store/")), key, vaultRead);
  if (op === "restore") return restore(previous, key, vaultRead);
  if (op === "key-info") return console.log(JSON.stringify({keyId:recovery.fingerprint(key), generations:ids.length, latest:selected}));
  if (op === "spare") {
    unpack(previous);
    recovery.spare(target, key);
    return console.log("予備鍵の作成・照合済み " + recovery.fingerprint(key));
  }
  if (op === "offline" || op === "rotate") {
    main(["verify"], true);
    if (op === "offline") return recovery.archive(target, ids, key, io);
    key = recovery.rotate(key, target, io);
  }
  const names = collect(), old = new Map(previous.map((item) => [item.name, item]));
  const missing = previous.filter(({ name }) => !names.includes(name));
  if (missing.length) fail("前回保存したファイルがありません。別フォルダへ復元して確認してください " + missing[0].name);
  if (op !== "rotate") guardRegister(previous, names);
  if (op === "filing-guard") {
    const docs = previous.filter(e => e.name.startsWith("data/receipts/filing-v1/"));
    unpack(docs);
    for (const file of docs) capture(file.name, file, false);
    return;
  }
  if (op === "guard") return;
  if (!names.length) fail("保存するファイルがありません");
  const save = op !== "verify";
  const entries = names.map((name) => capture(name, op === "rotate" ? null : old.get(name), save));
  for (const e of entries.filter(x => x.name.startsWith("data/pack-store/"))) {
    const record = JSON.parse(read(e.name));
    if (!record || typeof record !== "object" || Array.isArray(record)) fail("不正な帳簿ファイル " + e.name);
    const group = e.name.split("/")[3];
    const field = { "group-stripe": "rows", "group-journal": "entries", "group-settlements": "links",
      "group-preopening": "items", "group-subscriptions": "items", "group-evidence": "items" }[group];
    if (group === "group-outlook" && record.v!==1) fail("資金繰り・税金概算の記録を確認してください " + e.name);
    if (group === "group-insights" && (record.v!==1 || !Array.isArray(record.labels) || !Array.isArray(record.rules)))
      fail("分析用の記録を確認してください " + e.name);
    if (group === "group-subscriptions" && record.v !== 1) fail("契約台帳の版を確認してください " + e.name);
    if (field && !Array.isArray(record[field])) fail("帳簿の明細が読めません " + e.name);
    if (["group-reconcile", "group-return"].includes(group) && (!record.items || typeof record.items !== "object" || Array.isArray(record.items)))
      fail("照合記録が読めません " + e.name);
  }
  const byName = new Map(entries.map((e) => [e.name.normalize("NFC"), e.digest]));
  for (const name of names.filter((n) => n.startsWith(register + "/"))) {
    for (const item of JSON.parse(read(name)).items || []) {
      if (!item.sha256 || byName.get(item.file.normalize("NFC")) !== item.sha256)
        fail("証憑台帳と原本が一致しません " + item.id);
    }
  }
  if (op === "rotate" && (entries.length !== previous.length || entries.some(e => old.get(e.name)?.digest !== e.digest)))
    fail("鍵の更新中に保存対象が変わりました。更新を中断しました");
  const changed = op === "rotate" || entries.some((item) => item.digest !== old.get(item.name)?.digest);
  unpack(save ? entries : previous);
  if (!save && changed) fail("前回以降の変更があります。backup save が必要です");
  // Recheck after decrypting the chunks. Never publish a mixed generation.
  if (JSON.stringify(names) !== JSON.stringify(collect()) ||
      entries.some(e => capture(e.name, null, false).digest !== e.digest))
    fail("保存中に会計データが変わりました。編集を終えてから再実行してください");
  let generation = selected;
  if (save && changed) {
    const suffix = op === "rotate" || recovery.keyId(selected) ? "-k" + recovery.fingerprint(key) : "";
    const id = String(Math.max(Date.now(), Number(selected?.split("-")[0] || 0) + 1)) + "-" + crypto.randomUUID() + suffix + ".bin";
    const sealed = encrypt(Buffer.from(JSON.stringify(entries)), id);
    decrypt(sealed, id);
    publish(generations + "/" + id, sealed);
    generation = id;
    if (op === "rotate") console.log("更新後の鍵識別子 " + recovery.fingerprint(key));
  }
  if (snapshot) {
    const dest = local + "/snapshot-" + crypto.randomUUID();
    fs.mkdirSync(dest, { mode: 0o700 });
    try {
      const saved = JSON.parse(decrypt(read(generations + "/" + generation), generation));
      // Annual exports also need the policy documents from this exact generation.
      unpack(saved.filter(e => e.name.startsWith("data/pack-store/") ||
        (sources.includes(e.name) && e.name.startsWith("data/docs/") && e.name.endsWith(".md"))), dest);
      return console.log(JSON.stringify({ generation, dest }));
    } catch (error) {
      fs.rmSync(dest, { recursive: true });
      throw error;
    }
  }
  if (!quiet) console.log("会計バックアップ " + (changed ? "新規保存・検証済み" : "一致") + " 原本 " +
    entries.filter((e) => isOriginal(e.name)).length + "件 / 全" + entries.length + "ファイル / " + (ids.length + Number(changed)) + "世代");
}
try { main(process.argv.slice(2)); }
catch (err) { console.error("証憑バックアップ " + err.message); process.exitCode = 1; }
