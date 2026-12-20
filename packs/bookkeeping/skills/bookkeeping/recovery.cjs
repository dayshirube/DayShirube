"use strict";
// A new key can unwrap its predecessor, never its successor. The new
// generation manifest is the commit point, so abandoned links stay inert.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const {execFileSync} = require("node:child_process");
const fail = message => { throw new Error(message); };
const fingerprint = key => crypto.createHash("sha256").update(key).digest("hex");
const keyId = id => id?.match(/-k([a-f0-9]{64})\.bin$/)?.[1];
const validId = id => /^\d{13}-[0-9a-f-]{36}(-k[a-f0-9]{64})?\.bin$/.test(id);
const localPath = id => keyId(id) ? ".bookkeeping-local/keys/" + keyId(id) + ".key" : ".bookkeeping-local/recovery.key";

function outside(input, directory) {
  if (!input || !path.isAbsolute(input) || fs.lstatSync(input).isSymbolicLink())
    fail("別保管先はリンクを使わず絶対パスで指定してください");
  const full = fs.realpathSync(input);
  const stat = fs.statSync(full);
  if (directory ? !stat.isDirectory() : !stat.isFile()) fail("別保管先の種類を確認してください");
  const root = fs.realpathSync(".");
  if (full === root || full.startsWith(root + path.sep)) fail("別保管先は作業領域の外にしてください");
  for (let p = directory ? full : path.dirname(full); p !== path.dirname(p); p = path.dirname(p))
    if (fs.existsSync(path.join(p, ".git"))) fail("別保管先にGitの作業領域は使えません");
  return full;
}
function spare(dir, key) {
  const file = path.join(outside(dir, true), "bookkeeping-" + fingerprint(key) + ".key");
  fs.writeFileSync(file, key, {mode:0o400, flag:"wx", flush:true});
  if (!crypto.timingSafeEqual(loadSpare(file), key)) fail("予備鍵が一致しません");
}
function loadSpare(file) {
  const full = outside(file, false);
  const st = fs.statSync(full);
  if (st.size !== 32 || st.nlink !== 1 || (st.mode & 0o077)) fail("予備鍵の長さ・権限を確認してください");
  return fs.readFileSync(full);
}
function rotate(previous, dir, {encrypt, decrypt, publish}) {
  const key = crypto.randomBytes(32);
  const id = fingerprint(key);
  const wrapped = encrypt(previous, "prior/" + id, key);
  if (!crypto.timingSafeEqual(decrypt(wrapped, "prior/" + id, key), previous)) fail("旧鍵の確認に失敗しました");
  spare(dir, key);
  publish(".bookkeeping-local/keys/" + id + ".key", key);
  publish("data/receipt-backups/keys/" + id + ".bin", wrapped);
  return key;
}
function prior(key, read, decrypt) {
  const id = fingerprint(key);
  return decrypt(read("keys/" + id + ".bin"), "prior/" + id, key);
}
function select(ids, key, selected, read, decrypt) {
  let current = keyId(ids.at(-1));
  for (let i = ids.length - 1; i >= 0; i--) {
    const id = ids[i];
    if (current !== keyId(id)) {
      if (!current) fail("世代の鍵が不連続です");
      key = prior(key, read, decrypt);
      current = keyId(id);
    }
    if (current && current !== fingerprint(key)) fail("世代と鍵の識別子が異なります");
    if (id === selected) return key;
  }
  fail("世代がありません");
}

// A self-contained directory. Check names and links before every read.
function reader(dir) {
  return name => {
    const file = path.join(dir, name);
    if (!file.startsWith(dir + path.sep) || fs.realpathSync(file) !== file || !fs.statSync(file).isFile())
      fail("保全先のファイルが不正です");
    return fs.readFileSync(file);
  };
}
function verifySet(read, key, {decrypt, unpack}, copy) {
  const {ids} = JSON.parse(decrypt(read("index.bin"), "offline-index", key));
  if (!Array.isArray(ids) || !ids.length || !ids.every(validId) ||
      ids.some((id, i) => i && id <= ids[i-1])) fail("保全目録が不正です");
  let active = key, last = keyId(ids.at(-1));
  const seen = new Set();
  const get = name => {
    const data = read(name);
    if (copy && !seen.has(name)) { copy(name, data); seen.add(name); }
    return data;
  };
  for (const id of ids.slice().reverse()) {
    if (last !== keyId(id)) {
      if (!last) fail("保全目録の鍵順が不正です");
      active = prior(active, get, decrypt);
      last = keyId(id);
    }
    if (last && fingerprint(active) !== last) fail("保全世代と鍵が一致しません");
    const entries = JSON.parse(decrypt(get("generations/" + id), id, active));
    unpack(entries, null, active, get);
  }
  return ids;
}
function archive(dir, ids, key, io) {
  const parent = outside(dir, true);
  const name = "bookkeeping-" + crypto.randomUUID();
  const stage = path.join(parent, "." + name);
  const dest = path.join(parent, name);
  fs.mkdirSync(stage, {mode:0o700});
  const put = (rel, data) => {
    const file = path.join(stage, rel);
    fs.mkdirSync(path.dirname(file), {recursive:true, mode:0o700});
    fs.writeFileSync(file, data, {flag:"wx", mode:0o400, flush:true});
  };
  const index = io.encrypt(Buffer.from(JSON.stringify({ids})), "offline-index", key);
  put("index.bin", index);
  verifySet(rel => rel === "index.bin" ? index : io.read(rel), key, io, put);
  verifySet(reader(stage), key, io);
  for (const folder of ["objects","keys","generations","."]) {
    const target = path.join(stage, folder);
    if (fs.existsSync(target)) fs.chmodSync(target, 0o500);
  }
  fs.renameSync(stage, dest);
  console.log(JSON.stringify({folder:dest, generations:ids.length, keyId:fingerprint(key),
    state:"コピー検証済み・別媒体の書込保護と削除権限の分離は未確認"}));
}
function offline(op, folder, file, selected, io) {
  const dir = outside(folder, true);
  const read = reader(dir);
  const latest = loadSpare(file);
  const ids = verifySet(read, latest, io);
  if (op === "offline-lock") {
    if (process.platform !== "darwin" || fs.statSync(dir).dev === fs.statSync(".").dev ||
        fs.statSync(dir).dev === fs.statSync(file).dev)
      fail("Mac上の別媒体と、その媒体とは異なる予備鍵の保管先が必要です");
    // Only set the user immutable flag on the verified archive, never the disk or its parent.
    // This is an accidental-deletion guard. An owner can clear it, so it is not custody proof.
    const files = [];
    for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
      if (entry.name === "index.bin" && entry.isFile()) {
        files.push(path.join(dir, entry.name));
        continue;
      }
      if (!entry.isDirectory() || !["generations","objects","keys"].includes(entry.name))
        fail("保全対象以外のファイルがあります");
      const sub = path.join(dir, entry.name);
      for (const name of fs.readdirSync(sub)) {
        const target = path.join(sub, name);
        const st = fs.lstatSync(target);
        if (!st.isFile() || st.nlink !== 1 || st.dev !== fs.statSync(dir).dev ||
            !(entry.name === "generations" ? validId(name) : /^[a-f0-9]{64}\.bin$/.test(name)))
          fail("保全対象以外のファイルがあります");
        files.push(target);
      }
      files.push(sub);
    }
    if (fs.lstatSync(path.join(dir, "index.bin")).nlink !== 1) fail("目録にリンクがあります");
    files.push(dir);
    for (let i = 0; i < files.length; i += 64)
      execFileSync("/usr/bin/chflags", ["uchg", ...files.slice(i,i+64)], {stdio:"pipe"});
    return console.log("保全先にMacの変更禁止属性を設定しました。所有者は解除できるため別管理の確認が必要です");
  }
  if (op === "offline-check") {
    // Permissions alone are reversible by the file owner. Require a separate
    // mounted volume which is actually read-only for the current process.
    const readonly = execFileSync("python3", ["-I", "-c",
      "import os,sys; print(int(bool(os.statvfs(sys.argv[1]).f_flag & os.ST_RDONLY)))", dir],
      {encoding:"utf8"}).trim() === "1";
    if (!readonly || fs.statSync(dir).dev === fs.statSync(".").dev ||
        fs.statSync(dir).dev === fs.statSync(file).dev)
      fail("内容は一致。別媒体の読取専用マウントと鍵の別保管は未確認です");
    if (process.getuid() === 0 || [dir, path.dirname(dir)].some(p => fs.statSync(p).uid === process.getuid()))
      fail("別媒体の読取専用状態は確認済みです。保管先の所有者と日常利用者を分離してください");
    return console.log("全世代の復号、別媒体の読取専用状態、保管先所有者の分離を確認。管理者権限や媒体の保管は別途確認してください");
  }
  const id = selected || ids.at(-1);
  const key = select(ids, latest, id, read, io.decrypt);
  io.restore(JSON.parse(io.decrypt(read("generations/" + id), id, key)), key, read);
}
module.exports = {validId, keyId, fingerprint, localPath, rotate, spare, select, loadSpare, archive, offline};
