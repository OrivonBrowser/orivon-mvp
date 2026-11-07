// What the Extensions view compares between two draws of the Integrations page, to know whether its own cards are out of date.
import type { IntegrationRow } from '../../types.js'

/**
 * The extension rows of a snapshot as one string: what a card shows of its registry row (the switch, why Orivon turned it off and
 * the Web3 mark the providers gave it). A change to any other type's row leaves it as it was, so an open select or a message stays.
 */
export const extensionRowsKey = (rows: readonly IntegrationRow[]): string =>
  JSON.stringify(rows.filter((row) => row.type === 'extension').map((row) => [row.id, row.key, row.state, row.turnedOff, row.mark]))
