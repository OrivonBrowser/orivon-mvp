// The one reading of `*` in what an extension writes: sandboxed pages, menu patterns, tab queries.

/**
 * Whether the whole of `text` matches `pattern`, where `*` stands for any run of characters and the rest for itself.
 * Walks both once, and after a mismatch goes back only to the last star: an extension writes the pattern, so its worst
 * case must stay cheap, and a regular expression's would not.
 */
export function wildcardMatches (pattern: string, text: string): boolean {
  let p = 0
  let t = 0
  let star = -1
  let resume = 0
  while (t < text.length) {
    if (pattern[p] === '*') {
      star = p++
      resume = t
    } else if (p < pattern.length && pattern[p] === text[t]) {
      p++
      t++
    } else if (star >= 0) {
      p = star + 1
      t = ++resume
    } else {
      return false
    }
  }
  while (pattern[p] === '*') p++
  return p === pattern.length
}
