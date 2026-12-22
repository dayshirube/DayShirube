import { DOMOutputSpec } from 'prosemirror-model';

import Mark from '@/spec/mark';

// HTML inside a paragraph that has no tag, such as a comment. It is shown and saved exactly as written.
export class HTMLRaw extends Mark {
  get name() {
    return 'htmlRaw';
  }

  get schema() {
    return {
      inclusive: false,
      parseDOM: [{ tag: 'span[data-html-raw]' }],
      toDOM(): DOMOutputSpec {
        return ['span', { 'data-html-raw': 'true' }, 0];
      },
    };
  }
}
