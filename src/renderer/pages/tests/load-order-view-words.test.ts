import { describe, expect, it } from 'vitest'
import { RECORD_TYPES } from '../../../standards/record-types/index.js'
import { HOW_WORDS } from '../shared/load-order-view.js'

describe('what the foot of the load order says of a name\'s records', () => {
  it('names the text key of every record type, as the record types\' data gives them, in their order', () => {
    expect(HOW_WORDS).toBe("A name can carry several records: its owner's default (contenthash) and content.ipfs, content.bzz, content.arw, content.magnet, content.ethfs, contentcontract, content.https or content.http. Each row is one kind of record through one source. Ask first: Orivon uses that row only after you say yes on the page, for that one load. A change applies to the next page you open.")
    for (const definition of RECORD_TYPES) expect(HOW_WORDS, definition.recordType).toContain(definition.textKey)
  })
})
