# TOAST UI Editor (maintained here)

The editor behind notes and Markdown documents. NHN ended development with 3.2.3 in November 2026,
so the source of [nhn/tui.editor](https://github.com/nhn/tui.editor) `editor@3.2.3` lives here and is ours to fix.
MIT, see `LICENSE`. Tests, samples, the stand-alone viewer and the plugins were left out.

## Build

```bash
cd third_party/toastui-editor
npm ci --ignore-scripts
npm run build          # writes app/vendor/toastui-* and the entry in app/vendor/VENDOR.json
node build.mjs --check # fails when app/vendor/ does not match this source
```

Commit the source and the built files together. This directory is not part of a release.

## Changes from upstream

- Sanitizes with the DOMPurify the page loads (`page/dompurify.ts`)
- Parses lists pasted from Word in a document that runs no scripts (`pasteMsoList.ts`)
- Reads an empty task without a trailing space (`taskListItem.ts`)
- Keeps `$...$` and `$$ ... $$` exactly as written, and shows a `$$` block as a formula (`math.ts`, `customBlockView.ts`)
- Keeps footnote marks `[^1]` and notes `[^1]: ...` as written (`utils/common.ts`)
- Keeps HTML comments inside a paragraph, unclosed comments and broken tags as written; opening them used to throw.
  In lists and quotes they keep their place on every save (`htmlRaw.ts`, `toWwConvertors.ts`, `toMdNodeTypeWriters.ts`)
- Links bare addresses only when they have a dot where one belongs (`autoLinks.ts`; `extendedAutolinks` is off in DayShirube)
- Text with a `<` that is never closed no longer freezes the editor (`reEscapeHTML` in `utils/common.ts`)
- Bold and italics work next to Japanese and Chinese text (`**「重要」**です`): a CJK neighbour counts like a space (`inlines.ts`)
- Never sends usage statistics
- Newer ProseMirror, native `ResizeObserver`, and esbuild instead of webpack

## Upkeep

`python3 tools/deps.py check` looks up advisories for the editor and every package bundled in it. Versions are pinned in
`package.json`. To raise one, wait until it has been out for a week, build, then run the `memo-*`, `md-*`, `math`,
`mobile-memo*`, `editor-sanitizer` and `editor-escape` browser tests.
