import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { referenceCid } from '../../protocols/swarm/reference.js'
import { matchIdentifier, validateRecordType } from '../record-type.js'
import { RECORD_TYPES, recordTypeDefinition } from '../record-types/index.js'

// test:changed reads src/protocols/resolution/record-keys.ts

const DIRECTORY = join(import.meta.dirname, '../record-types')
const SITE_RECORDS = ['ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'web3', 'https', 'http']
/** The one record type whose ENS key is not `content.<type>`: ERC-6821 names it. */
const OWN_KEYS: Readonly<Record<string, string>> = { web3: 'contentcontract' }
const forms = (recordType: string, identifier: string) => matchIdentifier(recordTypeDefinition(recordType) ?? { format: 'orivon-record-type/1', recordType, identifierForms: [] }, identifier)

const IPFS_CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SWARM_CID = referenceCid('ca6357a08e317d15ec560fef34e4c45f8f19f01c372aa70f169edb7a2c9e5d5e')
const ARWEAVE_ID = 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U'
const HEX_64 = 'ab'.repeat(32)

describe('the record types Orivon defines', () => {
  it('are one JSON file each, named after the record type, and cover every record a site loads from', () => {
    const files = readdirSync(DIRECTORY).filter((name) => name.endsWith('.json')).map((name) => name.replace(/\.json$/, ''))
    expect([...files].sort()).toEqual([...SITE_RECORDS].sort())
    expect(RECORD_TYPES.map((definition) => definition.recordType).sort()).toEqual([...SITE_RECORDS].sort())
  })

  it('repeat no ENS key: the one constant beside the resolver names them', () => {
    for (const name of readdirSync(DIRECTORY).filter((entry) => entry.endsWith('.json'))) {
      expect(readFileSync(join(DIRECTORY, name), 'utf8')).not.toMatch(/content\.|"url"|ensKey/)
    }
  })

  // The constant arrives with the ENS text records (src/protocols/resolution/record-keys.ts, exporting RECORD_KEYS);
  // from then on this test runs, and until then the report shows it skipped.
  const keys = join(import.meta.dirname, '../../protocols/resolution/record-keys.ts')
  it.skipIf(!existsSync(keys))('every record type has its key in the one ENS constant', async () => {
    const { RECORD_KEYS } = await import(/* @vite-ignore */ keys) as { RECORD_KEYS: Record<string, string> }
    for (const recordType of SITE_RECORDS) expect(RECORD_KEYS[recordType], recordType).toBe(OWN_KEYS[recordType] ?? `content.${recordType}`)
  })

  it('every definition is valid as it stands', () => {
    for (const definition of RECORD_TYPES) expect(validateRecordType(definition).ok, definition.recordType).toBe(true)
  })
})

describe('identifiers a source may report', () => {
  it('ipfs reports a base32 CIDv1 and nothing else', () => {
    expect(forms('ipfs', `cid:${IPFS_CID}`)?.fixedByRecord).toBe(true)
    for (const refused of ['cid:QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', `cid:${IPFS_CID.toUpperCase()}`, `arw:${ARWEAVE_ID}`, 'cid:', IPFS_CID, `cid:${IPFS_CID}/path`]) {
      expect(forms('ipfs', refused), refused).toBeNull()
    }
  })

  it('bzz reports the CID of a Swarm manifest, which an IPFS source may not, and the other way round', () => {
    expect(SWARM_CID.startsWith('bah5acgza')).toBe(true)
    expect(forms('bzz', `cid:${SWARM_CID}`)).not.toBeNull()
    expect(forms('bzz', `cid:${IPFS_CID}`)).toBeNull()
    expect(forms('ipfs', `cid:${SWARM_CID}`)).toBeNull()
  })

  it('arw reports 43 base64url characters under its own prefix', () => {
    expect(forms('arw', `arw:${ARWEAVE_ID}`)).not.toBeNull()
    expect(forms('arw', `arw:${ARWEAVE_ID}x`)).toBeNull()
    expect(forms('arw', `arw:${ARWEAVE_ID.slice(1)}`)).toBeNull()
    expect(forms('arw', `cid:${IPFS_CID}`)).toBeNull()
  })

  it('magnet reports a v2 hash, or a v1 hash marked as the older one', () => {
    expect(forms('magnet', `btmh:1220${HEX_64}`)?.label).toBeUndefined()
    expect(forms('magnet', `btih:${'cd'.repeat(20)}`)?.label).toBe('older hash')
    for (const refused of [`btmh:${HEX_64}`, `btmh:1220${HEX_64.toUpperCase()}`, `btih:${'cd'.repeat(19)}`, `sha256:${HEX_64}`]) {
      expect(forms('magnet', refused), refused).toBeNull()
    }
  })

  it('ethfs reports the pointer of a File under its own prefix, in 40 lower-case hexadecimal digits, and the record fixes it', () => {
    const pointer = 'ab'.repeat(20)
    expect(forms('ethfs', `ethfs:${pointer}`)?.fixedByRecord).toBe(true)
    for (const refused of [`ethfs:0x${pointer}`, `ethfs:${pointer.toUpperCase()}`, `ethfs:${pointer.slice(1)}`, `ethfs:${pointer}0`, `btih:${pointer}`, `cid:${IPFS_CID}`, pointer]) {
      expect(forms('ethfs', refused), refused).toBeNull()
    }
    expect(forms('magnet', `ethfs:${pointer}`)).toBeNull()
  })

  it('web3 reports the contract and the block a page was read at, under the chain of ERC-3770, and only on Ethereum', () => {
    const address = 'ab'.repeat(20)
    expect(forms('web3', `eip155:1:0x${address}@19000000`)?.fixedByRecord).toBe(false)
    for (const refused of [`eip155:10:0x${address}@1`, `eip155:5:0x${address}@1`, `eip155:333:0x${address}@1`, `eip155:1:${address}@1`, `eip155:1:0x${address.toUpperCase()}@1`, `eip155:1:0x${address}`, `eip155:1:0x${address}@`, `eip155:1:0x${address.slice(1)}@1`, `eip155:1:0x${address}@${'1'.repeat(17)}`, `ethfs:${address}`, `1:0x${address}@1`]) {
      expect(forms('web3', refused), refused).toBeNull()
    }
  })

  it('https and http report an identity only when a DDOC record anchors it, and the record does not fix it', () => {
    for (const recordType of ['https', 'http']) {
      expect(forms(recordType, `sha256:${HEX_64}`)?.fixedByRecord, recordType).toBe(false)
      expect(forms(recordType, `cid:${IPFS_CID}`), recordType).toBeNull()
      expect(forms(recordType, `sha256:${HEX_64.slice(1)}`), recordType).toBeNull()
    }
  })

  it('a record type nobody defined accepts nothing', () => {
    expect(recordTypeDefinition('gopher')).toBeUndefined()
    expect(forms('gopher', 'cid:x')).toBeNull()
  })
})

describe('validateRecordType', () => {
  const valid = () => JSON.parse(JSON.stringify(RECORD_TYPES[0])) as Record<string, any>
  const errors = (input: unknown) => { const result = validateRecordType(input); return result.ok ? [] : result.errors }

  it('refuses a different format, an unknown field and a name that is not a word', () => {
    expect(errors({ ...valid(), format: 'orivon-record-type/2' })).toEqual([expect.stringContaining('format')])
    expect(errors({ ...valid(), ensKey: 'content.ipfs' })).toEqual([expect.stringContaining('unknown field')])
    expect(errors({ ...valid(), recordType: 'IPFS' })).toEqual([expect.stringContaining('recordType')])
    expect(errors(null)).not.toEqual([])
  })

  it('refuses a pattern that is not anchored or can take long to match', () => {
    for (const pattern of ['[a-z]{4}', '^[a-z]{4}', '^(a+)+$', '^a|b$', '^[a-z]+$', '^.{4}$', '^[a-z]{4}\\d$', '^[z-a]{4}$', '^' + '[a-z]{0,99}'.repeat(10) + '0$', '^[a-z]{0,9999}0$', '^[a-z]{257}$']) {
      const definition = valid()
      definition.identifierForms[0].pattern = pattern
      expect(errors(definition), pattern).toEqual([expect.stringContaining('pattern')])
    }
  })

  it('refuses an identifier too long to match, whatever the pattern', () => {
    expect(forms('ipfs', `cid:${IPFS_CID}${'a'.repeat(600)}`)).toBeNull()
  })

  it('refuses a repeated prefix, a form that does not say whether the record fixes it and a label with a control character', () => {
    const repeated = valid()
    repeated.identifierForms.push({ ...repeated.identifierForms[0] })
    expect(errors(repeated)).toEqual([expect.stringContaining('already a form')])
    const unsaid = valid()
    delete unsaid.identifierForms[0].fixedByRecord
    expect(errors(unsaid)).toEqual([expect.stringContaining('fixedByRecord')])
    const label = valid()
    label.identifierForms[0].label = 'older\u202ehash'
    expect(errors(label)).toEqual([expect.stringContaining('label')])
  })

  it('takes a record type with no form: it reports no identity', () => {
    expect(validateRecordType({ format: 'orivon-record-type/1', recordType: 'gopher', identifierForms: [] }).ok).toBe(true)
  })
})
