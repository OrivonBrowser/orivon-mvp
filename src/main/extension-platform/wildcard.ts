// The one reading of `*` in what an extension writes: sandboxed pages, menu patterns, tab queries.

/**
 * Whether the whole of `text` matches `pattern`, where `*` stands for any run of characters and the rest for itself.
 * Each piece between two stars is looked for once, with the engine's own text search: an extension writes both sides, so
 * neither a regular expression nor a walk that starts again at each character would keep its worst case cheap.
 */
export function wildcardMatches (pattern: string, text: string): boolean {
  const [head = '', ...pieces] = pattern.split('*')
  const tail = pieces.pop()
  if (tail === undefined) return text === head
  if (!text.startsWith(head) || !text.endsWith(tail)) return false
  let reached = head.length
  for (const piece of pieces) {
    const at = text.indexOf(piece, reached)
    if (at === -1) return false
    reached = at + piece.length
  }
  return reached <= text.length - tail.length
}
