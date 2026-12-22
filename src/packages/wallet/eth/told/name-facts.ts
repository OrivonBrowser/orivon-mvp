// The facts of a call a declaration words: the name reading's headline, rows and cautions in place of the unknown call's, with every caution the first reading added and the two rows
// the Crypto writes beside them. Pure.
import type { CryptoFacts } from '../../../../wallet/crypto.js'
import type { EthReading } from '../../../../wallet/eth/eth-facts.js'
import { withAdded } from './facts-fit.js'
import type { Chip, Row } from './facts-fit.js'

export function factsOfNameCall (base: CryptoFacts, named: EthReading, rows: readonly Row[]): CryptoFacts {
  const cautions = named.warnings.map((text): Chip => ({ kind: 'caution', text }))
  // A caution the first reading made of the plain call's own text is the same words again; a danger or another caution it added stays.
  return withAdded({ headline: named.headline, rows: named.rows.map((row) => ({ label: row.label, value: row.value })), chips: base.chips }, cautions, rows)
}
