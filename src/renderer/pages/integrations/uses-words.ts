// What a row says it uses, with no DOM: 'Uses ETH_NET_0_1_READONLY' when the browser-wide order answers, 'Uses Spare node' when
// the person named an integration for the row alone. Main works out who answers (`src/main/integrations/uses-facts.ts`); this
// only words it, the same for every type's list.
import type { RowUse } from './types.js'

/** A piece of the line; `warn` marks the part that says something is wrong. */
export interface UsesSegment {
  readonly text: string
  readonly warn?: true
}

const labelOf = (use: RowUse): string => use.via.kind === 'integration' ? use.via.name : use.code

/**
 * 'Uses A, B'. A use that can be done without reads 'when there is one', and so does one that nothing answers while the row
 * works on another family of its uses; one that is needed and that nothing answers reads 'A: nothing answers it', the part
 * that says so marked as a warning.
 */
export function usesSegments (uses: readonly RowUse[]): UsesSegment[] {
  if (uses.length === 0) return []
  const segments: UsesSegment[] = [{ text: 'Uses ' }]
  uses.forEach((use, at) => {
    if (at > 0) segments.push({ text: ', ' })
    if (use.optional || use.spared === true) segments.push({ text: `${labelOf(use)} when there is one` })
    else if (!use.answered) segments.push({ text: `${labelOf(use)}: nothing answers it`, warn: true })
    else segments.push({ text: labelOf(use) })
  })
  return segments
}

/** The line as one text. */
export const usesWords = (uses: readonly RowUse[]): string => usesSegments(uses).map((segment) => segment.text).join('')

/** A row chosen for one integration alone that the router passes over, so the browser-wide order answers. */
export const notAnsweringWords = (name: string, code: string): string => `${name} is chosen for ${code} but is not answering`

/** The lines that name each chosen row that is not answering. */
export const notAnsweringLines = (uses: readonly RowUse[]): string[] =>
  uses.flatMap((use) => use.notAnswering === undefined ? [] : [notAnsweringWords(use.notAnswering, use.code)])
