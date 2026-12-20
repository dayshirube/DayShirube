// Math between dollar signs is kept exactly as written, so Markdown never eats its _ * and \.
// "$5 and $10" is not math: the opening $ needs a character right after it, the closing $ one
// right before it and no letter or digit after it. app/js/core/math.js draws the same spans.
const MATH = String.raw`\$\$(?!widget\d)[^\n$]+\$\$|\$(?![\s$])(?:\\[^\n]|[^\n$\\])*(?<=\S)\$(?![A-Za-z0-9$])`;

export const reMathHere = new RegExp(`^(?:${MATH})`);
export const reMath = new RegExp(`(?<![A-Za-z0-9$\\\\])(?:${MATH})`, 'g');
