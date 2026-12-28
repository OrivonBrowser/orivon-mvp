import { describe, expect, it } from 'vitest'
import { RECORD_TYPES } from '../../../standards/record-types/index.js'
import { BUILTIN_ROWS, ROW_WORDS, badgeOfType } from '../load-order.js'
import { recordTypeName, recordsOf } from '../record-type-words.js'

describe('the names of record types', () => {
  it('names the types a source can load a site from', () => {
    expect(['ipfs', 'bzz', 'arw', 'magnet', 'https', 'http'].map(recordTypeName)).toEqual(['IPFS', 'Swarm', 'Arweave', 'Torrent', 'HTTPS', 'HTTP'])
    expect(recordsOf('arw')).toBe('Arweave records')
  })

  it('says each record type by the name its data gives, and the same on a row of the load order', () => {
    for (const definition of RECORD_TYPES) {
      expect(recordTypeName(definition.recordType), definition.recordType).toBe(definition.name)
      expect(badgeOfType(definition.recordType), definition.recordType).toBe(definition.name)
    }
    for (const type of ['ddoc', 'link', 'contenthash', 'sia']) expect(badgeOfType(type)).toBe(type.toUpperCase())
  })

  it('spells a type it has no name for in capitals, and never reads a name off the prototype', () => {
    expect(recordTypeName('sia')).toBe('SIA')
    expect(recordTypeName('constructor')).toBe('CONSTRUCTOR')
    expect(recordTypeName('toString')).toBe('TOSTRING')
  })

  it('agrees with the badge every built-in row carries', () => {
    for (const row of BUILTIN_ROWS) {
      if (row.id !== 'owner') expect(recordTypeName(row.type), row.id).toBe(ROW_WORDS[row.id].badge)
    }
  })
})
