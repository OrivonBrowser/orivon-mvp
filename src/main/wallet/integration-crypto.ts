// What one channel to an installed Crypto is (`CRYPTO_RULES_0_2`, called by the wallet alone): the call, the longest text it carries, and the
// facts a reading of it may hold, which are plain bounded text that the sheet draws under the Crypto's name as quoted words.
import type { CryptoFacts } from '../../wallet/crypto.js'
import { MAX_ROW_VALUE } from '../shell/confirm-sheet/confirm-spec.js'

/** The code the wallet asks a Crypto through. */
export { CRYPTO_RULES_CODE } from '../../integrations/dependency-graph.js'

/** Makes one call of `CRYPTO_RULES_0_2` to this Crypto's integration; resolves its answer, rejects when it could not answer. */
export type CryptoCall = (fn: string, args: readonly unknown[]) => Promise<unknown>

/** Longest text a call or an answer carries: the standard's own bound. */
export const MAX_RULES_TEXT = 262_144
/** The most rows and cautions a reading carries, and the longest headline, label and caution, as the standard bounds them. */
const MAX_ROWS = 80
const MAX_CHIPS = 4
const MAX_HEADLINE = 160
const MAX_LABEL = 40
const MAX_CHIP = 64

const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const onlyKeys = (value: Record<string, unknown>, allowed: readonly string[]): boolean => Object.keys(value).every((key) => allowed.includes(key))

/** The facts of an answer, or undefined when they are anything but a headline that says something, at most `MAX_ROWS` rows of a label and a value, and at most `MAX_CHIPS` cautions, all plain text within the bounds of the standard. */
export function factsOf (value: unknown): CryptoFacts | undefined {
  const facts = record(value)
  if (facts === undefined || !onlyKeys(facts, ['headline', 'rows', 'chips'])) return undefined
  const { headline, rows, chips } = facts
  if (typeof headline !== 'string' || headline.trim() === '' || headline.length > MAX_HEADLINE) return undefined
  if (!Array.isArray(rows) || rows.length > MAX_ROWS || !Array.isArray(chips) || chips.length > MAX_CHIPS) return undefined
  const kept: { label: string, value: string }[] = []
  for (const each of rows as unknown[]) {
    const row = record(each)
    if (row === undefined || !onlyKeys(row, ['label', 'value']) || typeof row['label'] !== 'string' || row['label'].length > MAX_LABEL || typeof row['value'] !== 'string' || row['value'].length > MAX_ROW_VALUE) return undefined
    kept.push({ label: row['label'], value: row['value'] })
  }
  const cautions: { kind: 'danger' | 'caution', text: string }[] = []
  for (const each of chips as unknown[]) {
    const chip = record(each)
    if (chip === undefined || !onlyKeys(chip, ['kind', 'text']) || (chip['kind'] !== 'danger' && chip['kind'] !== 'caution') || typeof chip['text'] !== 'string' || chip['text'].length > MAX_CHIP) return undefined
    cautions.push({ kind: chip['kind'], text: chip['text'] })
  }
  return { headline, rows: kept, chips: cautions }
}
