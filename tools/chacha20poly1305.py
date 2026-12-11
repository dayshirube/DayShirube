#!/usr/bin/env python3
"""ChaCha20-Poly1305 (RFC 8439) in the standard library only.

Used to encrypt notification text for the mobile app (tools/apppush.py) so that Apple and
DayShirube Cloud only carry ciphertext. The phone decrypts with CryptoKit's ChaChaPoly,
whose "combined" form is nonce (12 bytes) + ciphertext + tag (16 bytes), the same as seal().
Messages are small (a title and a line of text), so speed does not matter.
"""
from __future__ import annotations

import secrets
import struct

_MASK = 0xFFFFFFFF
_P = (1 << 130) - 5


def _rotl(v: int, n: int) -> int:
    return ((v << n) & _MASK) | (v >> (32 - n))


def _quarter(s: list[int], a: int, b: int, c: int, d: int) -> None:
    s[a] = (s[a] + s[b]) & _MASK; s[d] = _rotl(s[d] ^ s[a], 16)
    s[c] = (s[c] + s[d]) & _MASK; s[b] = _rotl(s[b] ^ s[c], 12)
    s[a] = (s[a] + s[b]) & _MASK; s[d] = _rotl(s[d] ^ s[a], 8)
    s[c] = (s[c] + s[d]) & _MASK; s[b] = _rotl(s[b] ^ s[c], 7)


def _block(key: bytes, counter: int, nonce: bytes) -> bytes:
    init = [0x61707865, 0x3320646E, 0x79622D32, 0x6B206574,
            *struct.unpack("<8I", key), counter & _MASK, *struct.unpack("<3I", nonce)]
    s = init[:]
    for _ in range(10):
        _quarter(s, 0, 4, 8, 12); _quarter(s, 1, 5, 9, 13); _quarter(s, 2, 6, 10, 14); _quarter(s, 3, 7, 11, 15)
        _quarter(s, 0, 5, 10, 15); _quarter(s, 1, 6, 11, 12); _quarter(s, 2, 7, 8, 13); _quarter(s, 3, 4, 9, 14)
    return struct.pack("<16I", *[(x + y) & _MASK for x, y in zip(s, init)])


def chacha20(key: bytes, counter: int, nonce: bytes, data: bytes) -> bytes:
    out = bytearray()
    for i in range(0, len(data), 64):
        ks = _block(key, counter + i // 64, nonce)
        out += bytes(x ^ y for x, y in zip(data[i:i + 64], ks))
    return bytes(out)


def poly1305(key: bytes, msg: bytes) -> bytes:
    r = int.from_bytes(key[:16], "little") & 0x0FFFFFFC0FFFFFFC0FFFFFFC0FFFFFFF
    s = int.from_bytes(key[16:], "little")
    acc = 0
    for i in range(0, len(msg), 16):
        n = int.from_bytes(msg[i:i + 16] + b"\x01", "little")
        acc = (acc + n) * r % _P
    return ((acc + s) & ((1 << 128) - 1)).to_bytes(16, "little")


def _pad16(b: bytes) -> bytes:
    return b"\x00" * (-len(b) % 16)


def _tag(key: bytes, nonce: bytes, aad: bytes, ct: bytes) -> bytes:
    otk = _block(key, 0, nonce)[:32]
    mac = aad + _pad16(aad) + ct + _pad16(ct) + struct.pack("<QQ", len(aad), len(ct))
    return poly1305(otk, mac)


def encrypt(key: bytes, nonce: bytes, plaintext: bytes, aad: bytes = b"") -> bytes:
    """Ciphertext + 16-byte tag."""
    if len(key) != 32 or len(nonce) != 12:
        raise ValueError("key must be 32 bytes and nonce 12 bytes")
    ct = chacha20(key, 1, nonce, plaintext)
    return ct + _tag(key, nonce, aad, ct)


def decrypt(key: bytes, nonce: bytes, data: bytes, aad: bytes = b"") -> bytes:
    if len(key) != 32 or len(nonce) != 12 or len(data) < 16:
        raise ValueError("bad input")
    ct, tag = data[:-16], data[-16:]
    if not secrets.compare_digest(_tag(key, nonce, aad, ct), tag):
        raise ValueError("authentication failed")
    return chacha20(key, 1, nonce, ct)


def seal(key: bytes, plaintext: bytes) -> bytes:
    """Random nonce + ciphertext + tag (CryptoKit ChaChaPoly.SealedBox(combined:))."""
    nonce = secrets.token_bytes(12)
    return nonce + encrypt(key, nonce, plaintext)


def open_sealed(key: bytes, combined: bytes) -> bytes:
    return decrypt(key, combined[:12], combined[12:])
