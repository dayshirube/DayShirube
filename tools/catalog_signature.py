"""試す版の公式 catalog.json 用の署名。配布側で sign、アプリ側は同梱した公開鍵で verify。"""
import argparse
import base64
import binascii
import hashlib
import hmac
import json
import shutil
import subprocess
from pathlib import Path

TRUST = Path(__file__).with_name("catalog-trust")


def message(catalog: dict) -> bytes:
    body = json.dumps(catalog, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return b"DayShirube official pack catalog v1\n" + body.encode("utf-8")


def openssl(*args, data: bytes):
    binary = shutil.which("openssl")
    if not binary:
        raise ValueError("公式カタログの署名確認には OpenSSL が必要です")
    return subprocess.run([binary, *args], input=data, capture_output=True, timeout=10)


def _der(data: bytes, pos: int, tag: int) -> tuple[bytes, int]:
    """DER の1項目（tag・長さ・中身）を読み、中身と次の位置を返す。"""
    if data[pos] != tag:
        raise ValueError("公開鍵の形が違います")
    size, pos = data[pos + 1], pos + 2
    if size & 0x80:
        count = size & 0x7F
        size, pos = int.from_bytes(data[pos:pos + count], "big"), pos + count
    return data[pos:pos + size], pos + size


def public_key(pem: str) -> tuple[int, int]:
    """PEM の RSA 公開鍵（SubjectPublicKeyInfo）から (n, e)。"""
    body = "".join(line for line in pem.splitlines() if line and not line.startswith("-----"))
    spki, _ = _der(base64.b64decode(body), 0, 0x30)
    algorithm, pos = _der(spki, 0, 0x30)
    if RSA_OID not in algorithm:
        raise ValueError("RSA の公開鍵ではありません")
    bits, _ = _der(spki, pos, 0x03)
    key, _ = _der(bits[1:], 0, 0x30)
    n, pos = _der(key, 0, 0x02)
    e, _ = _der(key, pos, 0x02)
    return int.from_bytes(n, "big"), int.from_bytes(e, "big")


RSA_OID = bytes.fromhex("06092a864886f70d010101")   # rsaEncryption
SHA256_PREFIX = bytes.fromhex("3031300d060960864801650304020105000420")   # DigestInfo（SHA-256）


def verify(catalog, signature):
    """RSA-3072・PKCS#1 v1.5・SHA-256 の署名を確かめる（OpenSSL の無い Windows でも動くよう Python だけで計算する）。"""
    try:
        raw = base64.b64decode(signature.strip(), validate=True)
    except (ValueError, AttributeError, binascii.Error):
        return False
    if len(raw) != 384:  # RSA-3072
        return False
    try:
        n, e = public_key((TRUST / "official.pem").read_text(encoding="ascii"))
    except (OSError, ValueError, IndexError):
        return False
    if n.bit_length() != 3072 or int.from_bytes(raw, "big") >= n:
        return False
    em = pow(int.from_bytes(raw, "big"), e, n).to_bytes(384, "big")
    digest = SHA256_PREFIX + hashlib.sha256(message(catalog)).digest()
    expected = b"\x00\x01" + b"\xff" * (384 - 3 - len(digest)) + b"\x00" + digest
    return hmac.compare_digest(em, expected)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("catalog", type=Path)
    p.add_argument("--key", required=True, type=Path)
    args = p.parse_args()
    result = openssl("dgst", "-sha256", "-sign", args.key, data=message(json.loads(args.catalog.read_bytes())))
    if result.returncode:
        raise SystemExit("署名できませんでした")
    args.catalog.with_suffix(args.catalog.suffix + ".sig").write_bytes(base64.b64encode(result.stdout) + b"\n")
