/* Sealed box for the password ledger. Everything runs in the page with WebCrypto:
 *   passphrase --PBKDF2-SHA256--> wrapping key --AES-256-GCM--> random data key --AES-256-GCM--> entries (JSON)
 * The server and the backup file only ever see the result. The box header is authenticated with both layers. */
"use strict";
const PasswordBox = (() => {
  const FORMAT = "dayshirube-passwords", ITERATIONS = 650000, MIN = 12;
  const random = (n) => crypto.getRandomValues(new Uint8Array(n));
  const b64 = (bytes) => { let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s); };
  const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const utf8 = (text) => new TextEncoder().encode(text);
  const aad = (...parts) => utf8(JSON.stringify([FORMAT, 1, ...parts]));
  const aadKey = (box) => aad("key", box.id, box.kdf.name, box.kdf.iterations, box.kdf.salt);
  const aadData = (box) => aad("data", box.id, box.rev);

  async function wrapper(passphrase, kdf) {
    const base = await crypto.subtle.importKey("raw", utf8(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: bytes(kdf.salt), iterations: kdf.iterations }, base,
      { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function seal(key, data, extra) {
    const iv = random(12);
    return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: extra }, key, data)) };
  }
  const unseal = async (key, part, extra) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(part.iv), additionalData: extra }, key, bytes(part.ct)));
  const session = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

  function check(box) {
    if (box?.format !== FORMAT) throw new Error("パスワードの控えのファイルではありません");
    if (box.v !== 1) throw new Error("この控えは新しい版の DayShirube で作られています。更新してから読み込んでください");
    const n = box.kdf?.iterations;
    if (box.kdf?.name !== "PBKDF2-SHA256" || !(n >= 600000 && n <= 5000000) || !box.key || !box.data) throw new Error("パスワードの控えのファイルではありません");
    return box;
  }
  /** The conditions for a passphrase. The screen shows them while typing, and weak() refuses by the same list. */
  function rules(passphrase) {
    const s = passphrase.normalize("NFKC");
    return [
      { id: "length", text: "12文字以上", ok: [...s].length >= MIN },
      { id: "mixed", text: "数字以外の文字も入っている", ok: /\D/.test(s) },
      { id: "kinds", text: "6種類以上の文字を使っている", ok: new Set(s).size >= 6 },
    ];
  }
  /** The first condition that is not met, or "" when the passphrase is fine. */
  const weak = (passphrase) => rules(passphrase).find((r) => !r.ok)?.text || "";

  /** A new box with a fresh data key. Returns { box, raw }; the caller wipes raw. */
  async function create(passphrase, entries, { id = b64(random(16)), rev = 1 } = {}) {
    const raw = random(32);
    const box = { format: FORMAT, v: 1, id, rev, kdf: { name: "PBKDF2-SHA256", iterations: ITERATIONS, salt: b64(random(16)) } };
    box.key = await seal(await wrapper(passphrase, box.kdf), raw, aadKey(box));
    box.data = await seal(await session(raw), utf8(JSON.stringify(entries)), aadData(box));
    return { box, raw };
  }
  /** The raw data key. Throws when the passphrase is wrong. */
  async function unlock(box, passphrase) {
    check(box);
    const key = await wrapper(passphrase, box.kdf);
    try { return await unseal(key, box.key, aadKey(box)); }
    catch { throw new Error("合言葉がちがうか、ファイルが壊れています"); }
  }
  async function read(box, key) {
    let list;
    try { list = JSON.parse(new TextDecoder().decode(await unseal(key, box.data, aadData(box)))); }
    catch { throw new Error("保管庫を開けませんでした。ファイルが壊れている可能性があります"); }
    return Array.isArray(list) ? list : [];
  }
  /** The next revision of a box with the same key. It is opened again before it is returned, so a bad write never leaves the page. */
  async function update(box, key, entries) {
    const next = { ...box, rev: box.rev + 1 }, text = JSON.stringify(entries);
    next.data = await seal(key, utf8(text), aadData(next));
    if (JSON.stringify(await read(next, key)) !== text) throw new Error("保存できませんでした");
    return next;
  }
  return { check, rules, weak, create, unlock, read, update, session, bytes, b64, random, ready: () => !!globalThis.crypto?.subtle };
})();
if (typeof module !== "undefined") module.exports = PasswordBox;
