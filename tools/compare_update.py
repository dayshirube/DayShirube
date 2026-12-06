#!/usr/bin/env python3
"""保存した基準・ローカル版と新しい ZIP をファイル単位で比較する。"""
import argparse
import hashlib
from pathlib import Path, PurePosixPath
import zipfile


def read_archive(path):
    with zipfile.ZipFile(path) as archive:
        entries = [entry for entry in archive.infolist() if not entry.is_dir()]
        if not entries:
            raise ValueError(f"空の ZIP です: {path}")
        parts = [PurePosixPath(entry.filename).parts for entry in entries]
        if any(not p or '..' in p or p[0] == '/' for p in parts):
            raise ValueError(f"不正なパスを含む ZIP です: {path}")
        roots = {p[0] for p in parts}
        if len(roots) != 1 or any(len(p) < 2 for p in parts):
            raise ValueError(f"ZIP の先頭フォルダを一意に判定できません: {path}")
        result = {}
        for entry, segments in zip(entries, parts):
            name = '/'.join(segments[1:])
            if name in result:
                raise ValueError(f"同じパスが重複しています: {name}")
            result[name] = hashlib.sha256(archive.read(entry)).digest()
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('incoming', type=Path, help='新しく受け取った ZIP')
    parser.add_argument('--base', type=Path, default=Path('.bridge-update/base.zip'))
    parser.add_argument('--local', type=Path, default=Path('.bridge-update/local.zip'))
    args = parser.parse_args()
    try:
        base, local, incoming = (read_archive(p) for p in (args.base, args.local, args.incoming))
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        parser.exit(2, f'比較できません: {error}\n')
    groups = {'両方で異なる変更・要確認': [], '同じ変更': [], 'ローカルのみ変更': [], '新版のみ変更': []}
    for name in sorted(base.keys() | local.keys() | incoming.keys()):
        old, ours, new = base.get(name), local.get(name), incoming.get(name)
        if ours == old and new == old:
            continue
        if ours == new:
            group = '同じ変更'
        elif ours == old:
            group = '新版のみ変更'
        elif new == old:
            group = 'ローカルのみ変更'
        else:
            group = '両方で異なる変更・要確認'
        def state(value):
            return 'なし' if value is None else 'あり'
        groups[group].append(f'{name} (基準:{state(old)} ローカル:{state(ours)} 新版:{state(new)})')
    for title, files in groups.items():
        print(f'\n{title}: {len(files)} 件')
        for name in files:
            print(f'  {name}')
    print('\nファイル単位の比較です。内容の互換性や、自動で安全に接合できるかは判断していません。')


if __name__ == '__main__':
    main()
