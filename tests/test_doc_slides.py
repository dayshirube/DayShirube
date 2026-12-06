"""tasks.py doc slides の、ブラウザを使わない部分（資料の分け方・PNG の余白の切り取り・SVG の大きさ）を検証する。"""
from pathlib import Path
import sys
import tempfile
import unittest
import zlib

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / 'tools'))
import doc_slides  # noqa: E402

MD = """# 試しの資料

> 最終更新: 2026-01-01

## 要約

| 項目 | 内容 |
|---|---|
| 目的 | 試す |

## 1. 図

![層](images/a.svg)

- 一つめ
  - 下の階層

## 2. 流れ

```mermaid
flowchart LR
  A --> B
```

<p class="no-print">画面だけの説明</p>

![表](images/t.html "400")
本文の段落
"""


class ParseTest(unittest.TestCase):
    def test_sections_and_embeds(self):
        o = doc_slides.parse(MD)
        self.assertEqual(o['title'], '試しの資料')
        self.assertEqual([s['heading'] for s in o['sections']], ['要約', '1. 図', '2. 流れ'])
        s0, s1, s2 = o['sections']
        self.assertEqual(s0['tables'], [[['項目', '内容'], ['目的', '試す']]])
        self.assertEqual(s1['embeds'], [{'alt': '層', 'src': 'images/a.svg', 'extra': ''}])
        self.assertEqual([(b['text'], b['depth']) for b in s1['bullets']], [('一つめ', 0), ('下の階層', 1)])
        self.assertEqual(s2['embeds'][0]['kind'], 'mermaid')
        self.assertIn('A --> B', s2['embeds'][0]['code'])
        self.assertEqual(s2['embeds'][1]['extra'], '400')
        self.assertEqual(s2['text'], ['本文の段落'])   # 引用・HTML の行は入れない


class TrimTest(unittest.TestCase):
    def test_trim_white_margin(self):
        w, h = 40, 30
        rows = []
        for y in range(h):
            r = bytearray(b'\xff' * w * 3)
            if 10 <= y < 15:
                for x in range(20, 25):
                    r[x * 3:x * 3 + 3] = b'\x10\x20\x30'
            rows.append(bytes(r))
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / 'a.png'
            p.write_bytes(doc_slides._png_write(w, h, 3, rows))
            self.assertEqual(doc_slides.trim(p, pad=2), (9, 9))
            w2, h2, bpp, rows2 = doc_slides._png_read(p.read_bytes())
            self.assertEqual((w2, h2, bpp), (9, 9, 3))
            self.assertEqual(bytes(rows2[4][6:9]), b'\x10\x20\x30')

    def test_read_filtered_png(self):
        # 行ごとに違うフィルター（Sub・Up・Average・Paeth）で書いた PNG も読める
        import struct
        w, h = 4, 4
        pix = [bytes((x * 10 + y, 100, 200) * 1)[0:3] for y in range(h) for x in range(w)]
        raw = b''
        prev = bytes(w * 3)
        for y in range(h):
            line = b''.join(pix[y * w:(y + 1) * w])
            f = y + 1
            enc = bytearray()
            for i, v in enumerate(line):
                a = line[i - 3] if i >= 3 else 0
                b, c = prev[i], prev[i - 3] if i >= 3 else 0
                if f == 1: pr = a
                elif f == 2: pr = b
                elif f == 3: pr = (a + b) // 2
                else:
                    p = a + b - c; pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                    pr = a if pa <= pb and pa <= pc else b if pb <= pc else c
                enc.append((v - pr) & 255)
            raw += bytes([f]) + bytes(enc)
            prev = line
        chunk = lambda t, b: struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b) & 0xFFFFFFFF)
        data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
        _, _, _, rows = doc_slides._png_read(data)
        self.assertEqual([bytes(r) for r in rows], [b''.join(pix[y * w:(y + 1) * w]) for y in range(h)])


class SvgSizeTest(unittest.TestCase):
    def test_size(self):
        self.assertEqual(doc_slides.svg_size('<svg width="760" height="380" viewBox="0 0 760 380">'), (760, 380))
        self.assertEqual(doc_slides.svg_size('<svg viewBox="0 0 300 150">'), (300, 150))
        self.assertEqual(doc_slides.svg_size('<svg>'), (800, 450))


if __name__ == '__main__':
    unittest.main()
