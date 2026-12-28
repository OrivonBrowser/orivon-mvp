// The text of `edit_file`: replace one exact span, and only when it occurs once, so the agent never changes a place it did not mean.

export type EditResult =
  | { readonly ok: true, readonly text: string }
  | { readonly ok: false, readonly reason: 'empty' | 'none' | 'many' | 'same', readonly count: number, readonly words: string }

/** Places in `text` where `span` starts, counting ones that overlap. */
function occurrences (text: string, span: string): number {
  let count = 0
  for (let at = text.indexOf(span); at !== -1; at = text.indexOf(span, at + 1)) count += 1
  return count
}

export function replaceOnce (text: string, span: string, replacement: string): EditResult {
  if (span === '') return { ok: false, reason: 'empty', count: 0, words: 'The span to replace is empty. Give the exact text to replace.' }
  if (span === replacement) return { ok: false, reason: 'same', count: 0, words: 'The replacement is the same as the span, so nothing was changed.' }
  const count = occurrences(text, span)
  if (count === 0) return { ok: false, reason: 'none', count, words: 'The span does not occur in the file, so nothing was changed. It must match exactly, spaces and line breaks included: read the file again.' }
  if (count > 1) return { ok: false, reason: 'many', count, words: `The span occurs ${String(count)} times, so nothing was changed. Add the text around it until it occurs exactly once.` }
  const at = text.indexOf(span)
  return { ok: true, text: text.slice(0, at) + replacement + text.slice(at + span.length) }
}
