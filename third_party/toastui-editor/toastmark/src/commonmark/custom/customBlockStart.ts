import { BlockStart, Matched } from '../blockStarts';
import { CustomBlockNode } from '../node';
import { Parser } from '../blocks';

const reCustomBlock = /^(\$\$)(\s*[a-zA-Z])+/;
const reCanBeCustomInline = /^(\$\$)(\s*[a-zA-Z])+.*(\$\$)/;

// A bare $$ line opens a math block, but only when a closing line follows.
function opensMath(parser: Parser) {
  return (
    parser.currentLine.trimEnd() === '$$' &&
    parser.lines.indexOf('$$', parser.lineNumber) >= 0
  );
}

export const customBlock: BlockStart = (parser) => {
  let match;
  if (
    !parser.indented &&
    !reCanBeCustomInline.test(parser.currentLine) &&
    (match =
      parser.currentLine.match(reCustomBlock) || (opensMath(parser) ? ['$$', '$$'] : null))
  ) {
    const syntaxLength = match[1].length;
    parser.closeUnmatchedBlocks();

    const container = parser.addChild('customBlock', parser.nextNonspace) as CustomBlockNode;
    container.syntaxLength = syntaxLength;
    container.offset = parser.indent;

    parser.advanceNextNonspace();
    parser.advanceOffset(syntaxLength, false);
    return Matched.Leaf;
  }
  return Matched.None;
};
