/**
 * Source text for the wiring scans: comments removed, string literals kept.
 *
 * One left-to-right pass, so whichever starts first wins: a quoted string is kept whole (a `//` or `/*` inside it is not a
 * comment), a block comment and a line comment are dropped. A line comment only counts at the start of a line or after
 * white space, so the two slashes inside a regular expression that matches `https://` are left alone. Template literals
 * are not parsed; an apostrophe inside one can only affect the rest of its own line.
 */
export function stripComments(source: string): string {
  return source.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, (m) => (m.startsWith('/*') || m.startsWith('//') ? '' : m));
}
