import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { referenceCid } from '../../packages/swarm/library/reference.js'
import { RECORD_TYPE_FORMAT, matchIdentifier, validateRecordType, validateRecordTypes, validateUnreadCodes } from '../record-type.js'
import type { RecordTypeDefinition } from '../record-type.js'
import { RECORD_TYPES, UNREAD_CODE_NAMES, recordTypeDefinition } from '../record-types/index.js'
import { textKeyOf } from '../record-reading.js'

// test:changed reads src/protocols/resolution/record-keys.ts

const DIRECTORY = join(import.meta.dirname, '../record-types')
/** The one file of the folder that is no record type: the names of the contenthash codes no type reads. */
const UNREAD_CODES_FILE = 'unread-codes.json'
const SITE_RECORDS = ['ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'web3', 'https', 'http']
/** The one record type whose ENS key is not `content.<type>`: ERC-6821 names it. */
const OWN_KEYS: Readonly<Record<string, string>> = { web3: 'contentcontract' }
const forms = (recordType: string, identifier: string) => matchIdentifier(recordTypeDefinition(recordType) ?? { format: RECORD_TYPE_FORMAT, recordType, identifierForms: [] }, identifier)

const IPFS_CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SWARM_CID = referenceCid('ca6357a08e317d15ec560fef34e4c45f8f19f01c372aa70f169edb7a2c9e5d5e')
const ARWEAVE_ID = 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U'
const HEX_64 = 'ab'.repeat(32)

describe('the record types Orivon defines', () => {
  it('are one JSON file each, named after the record type, and cover every record a site loads from', () => {
    const files = readdirSync(DIRECTORY).filter((name) => name.endsWith('.json') && name !== UNREAD_CODES_FILE).map((name) => name.replace(/\.json$/, ''))
    expect([...files].sort()).toEqual([...SITE_RECORDS].sort())
    expect(RECORD_TYPES.map((definition) => definition.recordType).sort()).toEqual([...SITE_RECORDS].sort())
  })

  it('hold each type\'s text key, as the constant beside the resolver does until that constant reads them', () => {
    for (const definition of RECORD_TYPES) expect(textKeyOf(definition.recordType), definition.recordType).toBe(OWN_KEYS[definition.recordType] ?? `content.${definition.recordType}`)
    for (const name of readdirSync(DIRECTORY).filter((entry) => entry.endsWith('.json') && entry !== UNREAD_CODES_FILE)) {
      expect(readFileSync(join(DIRECTORY, name), 'utf8')).not.toMatch(/"url"|ensKey/)
    }
  })

  // The constant that gathers the keys (src/protocols/resolution/record-keys.ts, exporting RECORD_KEYS) reads them from the files.
  const keys = join(import.meta.dirname, '../../protocols/resolution/record-keys.ts')
  it.skipIf(!existsSync(keys))('every record type has its key in the one ENS constant', async () => {
    const { RECORD_KEYS } = await import(/* @vite-ignore */ keys) as { RECORD_KEYS: Record<string, string> }
    for (const recordType of SITE_RECORDS) expect(RECORD_KEYS[recordType], recordType).toBe(textKeyOf(recordType))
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
    expect(errors({ ...valid(), format: 'orivon-record-type/1' })).toEqual([expect.stringContaining('format')])
    expect(errors({ ...valid(), format: 'orivon-record-type/3' })).toEqual([expect.stringContaining('format')])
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
    expect(validateRecordType({ format: RECORD_TYPE_FORMAT, recordType: 'gopher', identifierForms: [] }).ok).toBe(true)
  })
})

describe('validateRecordType, the fields that say how its records read', () => {
  const valid = (type = 'ipfs') => JSON.parse(JSON.stringify(recordTypeDefinition(type))) as Record<string, any>
  const errors = (input: unknown) => { const result = validateRecordType(input); return result.ok ? [] : result.errors }
  const refuses = (change: (definition: Record<string, any>) => void, mention: string, type = 'ipfs') => {
    const definition = valid(type)
    change(definition)
    expect(errors(definition), mention).toEqual([expect.stringContaining(mention)])
  }
  const mentions = (change: (definition: Record<string, any>) => void, mention: string, type = 'ipfs') => {
    const definition = valid(type)
    change(definition)
    expect(errors(definition), mention).toEqual(expect.arrayContaining([expect.stringContaining(mention)]))
  }

  it('takes every file as it stands, and a type with none of the fields', () => {
    for (const definition of RECORD_TYPES) expect(validateRecordType(JSON.parse(JSON.stringify(definition))).ok, definition.recordType).toBe(true)
    expect(validateRecordType({ format: RECORD_TYPE_FORMAT, recordType: 'gopher', identifierForms: [] }).ok).toBe(true)
  })

  it('refuses a name that is no printable text, a key that is no key, and a flag that is not true', () => {
    refuses((definition) => { definition.name = 'x'.repeat(25) }, 'name')
    refuses((definition) => { definition.name = 'IP\u202eFS' }, 'name')
    refuses((definition) => { definition.name = '' }, 'name')
    refuses((definition) => { definition.textKey = 'Content.ipfs' }, 'textKey')
    refuses((definition) => { definition.textKey = 'k'.repeat(33) }, 'textKey')
    refuses((definition) => { definition.textKey = 'url' }, 'textKey')
    refuses((definition) => { definition.readerChecks = false }, 'readerChecks')
  })

  it('takes the fields of a fetch by address and of a read from a node, and refuses what is not bounded text, a key told of with no key, and a node read of a type no reader checks', () => {
    const fixture = { format: RECORD_TYPE_FORMAT, recordType: 'gopher', identifierForms: [], readerChecks: true, readsFromNodeOnly: true, addressWords: { refusal: 'that is no gopher id', notAWord: 'a gopher id is one word' } }
    expect(errors(fixture)).toEqual([])
    refuses((definition) => { definition.addressWords = { refusal: '' } }, 'addressWords.refusal')
    refuses((definition) => { definition.addressWords = { refusal: 'x'.repeat(161) } }, 'addressWords.refusal')
    refuses((definition) => { definition.addressWords = { refusal: 'a\u202eb' } }, 'addressWords.refusal')
    refuses((definition) => { definition.addressWords = { notAWord: 'x' } }, 'addressWords')
    refuses((definition) => { definition.addressWords.other = 'x' }, 'unknown field')
    refuses((definition) => { definition.addressWords = { refusal: 'x', ofKey: 'a key' } }, 'addressWords.ofKey', 'arw')
    refuses((definition) => { definition.readsFromNodeOnly = false }, 'readsFromNodeOnly', 'bzz')
    refuses((definition) => { definition.readsFromNodeOnly = true }, 'readsFromNodeOnly', 'arw')
  })

  it('says, in the data, how each type tells a page of a value that names none of its content, and which types are read from a node alone', () => {
    const words = Object.fromEntries(RECORD_TYPES.flatMap((definition) => definition.addressWords === undefined ? [] : [[definition.recordType, definition.addressWords]]))
    expect(words).toEqual({
      ipfs: { refusal: 'that is not a content id', notAWord: 'an IPFS record is a content id and nothing else: no path, no name and no key', ofKey: 'a key names something that is looked up, not content' },
      bzz: { refusal: 'a Swarm record is a reference of 64 hexadecimal characters or a Swarm content id' },
      arw: { refusal: 'an Arweave record is a transaction id of 43 characters' },
      magnet: { refusal: 'a torrent record is an info-hash, bare or in a magnet link' },
      https: { refusal: 'a page reaches the web through its own network grants, never through a fetch by address' },
      http: { refusal: 'a page reaches the web through its own network grants, never through a fetch by address' }
    })
    expect(RECORD_TYPES.filter((definition) => definition.readsFromNodeOnly === true).map((definition) => definition.recordType)).toEqual(['bzz'])
  })

  it('refuses a spelling that is not on the list, a parameter out of range and a field the spelling does not have', () => {
    refuses((definition) => { definition.content = { spelling: 'cid2' } }, 'content.spelling')
    refuses((definition) => { definition.content = { spelling: 'cid', bytes: 32 } }, 'unknown field')
    refuses((definition) => { definition.content = { spelling: 'digest', hash: 27, bytes: 0, codec: 250 } }, 'content.bytes')
    refuses((definition) => { definition.content = { spelling: 'digest', hash: 2 ** 32, bytes: 32, codec: 250 } }, 'content.hash')
    refuses((definition) => { definition.content = { spelling: 'digest', hash: 27, bytes: 32 } }, 'content.codec: required')
    refuses((definition) => { definition.content = { spelling: 'base64url', bytes: 65 } }, 'content.bytes')
    refuses((definition) => { definition.content = { spelling: 'digest', hash: 27, bytes: 32, codec: 250, withheld: [{ hex: 64, word: 'x' }] } }, 'content.withheld[0].hex')
    refuses((definition) => { definition.content = { spelling: 'digest', hash: 27, bytes: 32, codec: 250, withheld: [{ hex: 129, word: 'x' }] } }, 'content.withheld[0].hex')
    refuses((definition) => { definition.content = { spelling: 'digest', hash: 27, bytes: 32, codec: 250, withheld: Array.from({ length: 5 }, (_, index) => ({ hex: 100 + index * 2, word: 'x' })) } }, 'content.withheld')
    refuses((definition) => { definition.content.hashes = [] }, 'content.hashes', 'magnet')
    refuses((definition) => { definition.content.hashes[1].hex = 65 }, 'content.hashes[1].hex', 'magnet')
    refuses((definition) => { definition.content.hashes[1].lead = '12345' }, 'content.hashes[1].lead', 'magnet')
    refuses((definition) => { definition.content.hashes[0].base32 = false }, 'base32', 'magnet')
    refuses((definition) => { definition.content.hashes[1].base32 = true }, 'base32', 'magnet')
    refuses((definition) => { definition.content.hashes[1].bare = true }, 'at most one hash', 'magnet')
    refuses((definition) => { definition.content.hashes[1].prefix = 'btih' }, 'already a hash', 'magnet')
    refuses((definition) => { definition.content.hashes[1].prefix = 'sha1' }, 'identifier form its record fixes', 'magnet')
  })

  it('refuses a key that is not one, and a contenthash entry that is not either a code or a text form', () => {
    refuses((definition) => { definition.key.base = 'base64' }, 'key.base')
    refuses((definition) => { definition.key.codec = -1 }, 'key.codec')
    refuses((definition) => { definition.key.spelling = 'cid' }, 'key.spelling')
    refuses((definition) => { definition.contenthash[0].code = 2 ** 32 }, 'contenthash[0].code')
    refuses((definition) => { definition.contenthash[0].code = 1.5 }, 'contenthash[0].code')
    refuses((definition) => { definition.contenthash[1].code = definition.contenthash[0].code }, 'is already a code')
    refuses((definition) => { definition.contenthash[0].reads = 'both' }, 'contenthash[0].reads')
    refuses((definition) => { definition.contenthash[0].textForm = 'ipfs' }, 'a code or a textForm')
    refuses((definition) => { delete definition.contenthash[0].code; delete definition.contenthash[0].reads }, 'a code or a textForm')
    refuses((definition) => { definition.contenthash = Array.from({ length: 5 }, (_, index) => ({ code: index, reads: 'content', word: 'x' })) }, 'contenthash')
    refuses((definition) => { definition.contenthash[0].textForm = 'nothing'; delete definition.contenthash[0].code; delete definition.contenthash[0].reads }, 'names no text form that reads content')
    refuses((definition) => { definition.contenthash[0].word = '' }, 'contenthash[0].word')
  })

  it('refuses a text form with more than four prefixes, a prefix that is not visible text or is too long, and a protocol or a prefix a type repeats', () => {
    refuses((definition) => { definition.text[0].prefixes = ['a://', 'b://', 'c://', 'd://', 'e://'] }, 'text[0].prefixes')
    refuses((definition) => { definition.text[0].prefixes = [] }, 'text[0].prefixes')
    refuses((definition) => { definition.text[0].prefixes = ['x'.repeat(17)] }, 'text[0].prefixes')
    refuses((definition) => { definition.text[0].prefixes = ['a b://'] }, 'text[0].prefixes')
    refuses((definition) => { definition.text[0].prefixes = ['ipfs://', 'ipfs://'] }, 'is already a prefix')
    refuses((definition) => { definition.text[1].prefixes = ['ipfs://'] }, 'is already a prefix')
    refuses((definition) => { definition.text[1].protocol = 'ipfs' }, 'is already a form')
    refuses((definition) => { definition.text[0].protocol = 'IPFS' }, 'text[0].protocol')
    refuses((definition) => { definition.text[0].reads = 'anything' }, 'text[0].reads')
    refuses((definition) => { delete definition.text[0].bare; definition.text[1].bare = true }, 'text[1].bare')
    refuses((definition) => { definition.text[1].bare = true; definition.text[1].reads = 'content' }, 'at most one form')
    refuses((definition) => { definition.text[0].chains = [{ name: 'eth', ids: ['eth'] }] }, 'only a contract form')
    refuses((definition) => { definition.text = Array.from({ length: 5 }, (_, index) => ({ protocol: `p${index}`, prefixes: [`p${index}://`], reads: 'content' })) }, 'text')
  })

  it('refuses a contract form with no chains, a chain that is not a label, a web address that is not its scheme, and a reading with nothing to read', () => {
    refuses((definition) => { delete definition.text[0].chains }, 'text[0].chains', 'web3')
    refuses((definition) => { definition.text[0].chains[0].name = 'ETH' }, 'text[0].chains[0].name', 'web3')
    refuses((definition) => { definition.text[0].chains[0].ids = [] }, 'text[0].chains[0].ids', 'web3')
    refuses((definition) => { definition.text[0].chains[0].ids = ['a b'] }, 'text[0].chains[0].ids[0]', 'web3')
    refuses((definition) => { definition.text[0].prefixes = ['http://'] }, 'web address', 'https')
    refuses((definition) => { definition.text[0].prefixes = ['https://', 'https://x/'] }, 'web address', 'https')
    refuses((definition) => { definition.text[0].bare = true }, 'text[0].bare', 'https')
    mentions((definition) => { delete definition.content }, 'declares no content')
    mentions((definition) => { delete definition.key }, 'declares no key')
    refuses((definition) => { definition.content = { spelling: 'file-pointer', bytes: 20 } }, 'content: the record type must have exactly one identifier form its record fixes', 'web3')
  })

  it('refuses a contenthash that carries a spelling no contenthash is, and a DNSLink value of a spelling none is read from', () => {
    refuses((definition) => { definition.contenthash = [{ code: 1, reads: 'content', word: 'x' }] }, 'is not carried as bytes', 'magnet')
    refuses((definition) => { definition.dnslink = [{ namespace: '/ipfs/', checked: true }] }, 'is not read from a DNSLink value')
    refuses((definition) => { definition.dnslink = [{ namespace: 'ipfs/' }] }, 'dnslink[0].namespace')
    refuses((definition) => { definition.dnslink = [{ namespace: '/ipfs/' }, { namespace: '/ipfs/' }] }, 'is already a namespace')
    refuses((definition) => { definition.dnslink[0].checked = false }, 'dnslink[0].checked')
  })
})

describe('validateRecordTypes', () => {
  const copy = () => JSON.parse(JSON.stringify(RECORD_TYPES)) as RecordTypeDefinition[] & Array<Record<string, any>>
  const refused = (change: (list: Array<Record<string, any>>) => void): string[] => {
    const list = copy()
    change(list)
    const result = validateRecordTypes(list)
    return result.ok ? [] : [...result.errors]
  }
  const named = (type: string, list: Array<Record<string, any>>) => list.find((definition) => definition.recordType === type) as Record<string, any>

  it('takes the list the build defines', () => {
    expect(validateRecordTypes(RECORD_TYPES)).toEqual({ ok: true })
  })

  it('refuses a contenthash code two types share, and a text form of a contenthash whose prefix another type starts with', () => {
    expect(refused((list) => { named('bzz', list).contenthash[0].code = 227 })).toEqual([expect.stringContaining('contenthash code 227 is named by ipfs and by bzz')])
    expect(refused((list) => {
      named('arw', list).contenthash[0] = { textForm: 'arw', word: 'x' }
      named('arw', list).text[0].prefixes = ['eth://x']
    })).toEqual([expect.stringContaining('contenthash text')])
  })

  it('refuses a contenthash code whose bytes begin with the text prefix of a contenthash form, or are begun by it, since a contenthash is read as that text before any code', () => {
    // eth:// starts with the byte 0x65, which is the whole varint of the code 101; a longer code never starts with a letter, since its first byte has the high bit set.
    expect(refused((list) => { named('bzz', list).contenthash[0].code = 101 })).toEqual([expect.stringContaining('contenthash code 101 of bzz and contenthash text "eth://" of ethfs read the same values')])
    expect(refused((list) => { named('bzz', list).contenthash[0].code = 0x65 + 0x80 * 5 })).toEqual([])
    expect(refused((list) => {
      named('bzz', list).contenthash[0].code = 101
      named('ethfs', list).text[0].prefixes = ['e']
    })).toEqual([expect.stringContaining('contenthash code 101 of bzz and contenthash text "e" of ethfs read the same values')])
  })

  it('refuses a text prefix, a protocol word, a record type, a text key or a name two types share', () => {
    expect(refused((list) => { named('arw', list).text[0].prefixes = ['bzz://'] })).toEqual([expect.stringContaining('text prefix "bzz://" is named by bzz and by arw')])
    expect(refused((list) => { named('arw', list).text[0].protocol = 'bzz' })).toEqual([expect.stringContaining('protocol word "bzz"')])
    expect(refused((list) => { named('arw', list).textKey = 'content.bzz' })).toEqual([expect.stringContaining('text key "content.bzz"')])
    expect(refused((list) => { named('arw', list).name = 'swarm' })).toEqual([expect.stringContaining('name "swarm"')])
    expect(refused((list) => { list.push(structuredClone(named('arw', list))) }).join('\n')).toContain('record type "arw"')
  })

  it('refuses a DNSLink namespace two types share, or one that starts with another\'s', () => {
    expect(refused((list) => { named('magnet', list).dnslink[0].namespace = '/arw/' })).toEqual([expect.stringContaining('DNSLink namespace')])
    expect(refused((list) => { named('magnet', list).dnslink[0].namespace = '/arw/x/' })).toEqual([expect.stringContaining('DNSLink namespace')])
  })

  it('pins the table: which code, prefix, namespace and protocol word is which type\'s, as the readers before the data had them', () => {
    const table = (pick: (definition: RecordTypeDefinition) => ReadonlyArray<readonly [string | number, string]>): Record<string, string> => Object.fromEntries(RECORD_TYPES.flatMap(pick).map(([key, type]) => [String(key), type]))
    expect(table((definition) => (definition.contenthash ?? []).flatMap((entry) => 'code' in entry ? [[entry.code, `${definition.recordType} ${entry.reads} ${entry.word}`] as const] : []))).toEqual({
      227: 'ipfs content ipfs', 229: 'ipfs key-or-dns ipns', 228: 'bzz content swarm', 11704592: 'arw content arweave'
    })
    expect(table((definition) => (definition.contenthash ?? []).flatMap((entry) => 'textForm' in entry ? [[(definition.text ?? []).find((form) => form.protocol === entry.textForm)?.prefixes[0] ?? '?', `${definition.recordType} ${entry.word}`] as const] : []))).toEqual({ 'eth://': 'ethfs eth' })
    expect(table((definition) => (definition.text ?? []).flatMap((form) => form.prefixes.map((prefix) => [prefix, `${definition.recordType} ${form.protocol} ${form.reads}${form.bare === true ? ' bare' : ''}${form.asDefault === true ? ' default' : ''}`] as const)))).toEqual({
      'ipfs://': 'ipfs ipfs content bare default', '/ipfs/': 'ipfs ipfs content bare default', 'ipns://': 'ipfs ipns key-or-dns default', '/ipns/': 'ipfs ipns key-or-dns default',
      'bzz://': 'bzz bzz content bare default', 'ar://': 'arw arw content bare default', 'magnet:?': 'magnet magnet content', 'eth://': 'ethfs eth content default',
      'web3://': 'web3 web3 contract bare default', 'https://': 'https https web-address', 'http://': 'http http web-address'
    })
    expect(table((definition) => (definition.dnslink ?? []).map((entry) => [entry.namespace, `${definition.recordType}${entry.checked === true ? ' checked' : ''}`] as const))).toEqual({
      '/ipfs/': 'ipfs', '/ipns/': 'ipfs', '/arw/': 'arw checked', '/magnet/': 'magnet checked'
    })
    expect(table((definition) => definition.readerChecks === true ? [[definition.recordType, 'checks'] as const] : [])).toEqual({ ipfs: 'checks', bzz: 'checks' })
    expect(table((definition) => definition.key === undefined ? [] : [[definition.recordType, `${definition.key.codec} ${definition.key.base} ${definition.key.name}`] as const])).toEqual({ ipfs: '114 base36 IPNS' })
    expect(table((definition) => definition.content === undefined ? [] : [[definition.recordType, definition.content.spelling] as const])).toEqual({ ipfs: 'cid', bzz: 'digest', arw: 'base64url', magnet: 'info-hash', ethfs: 'file-pointer' })
  })
})

describe('the codes no record type reads', () => {
  it('are named in one small file, and each is a code no type reads', () => {
    expect([...UNREAD_CODE_NAMES.keys()]).toEqual([0x01bc, 0x01bd, 0xb19910])
    for (const name of UNREAD_CODE_NAMES.values()) expect(name).toMatch(/^[a-z0-9]{1,24}$/)
  })

  it('refuse a code a record type reads, a code twice, a name that is no text, and a list that is no list', () => {
    const read = new Set([227, 229])
    const base = { format: 'orivon-unread-codes/1', codes: [{ code: 444, name: 'alpha' }] }
    expect(validateUnreadCodes(base, read)).toMatchObject({ ok: true })
    const errorsOf = (input: unknown): readonly string[] => { const result = validateUnreadCodes(input, read); return result.ok ? [] : result.errors }
    expect(errorsOf({ ...base, codes: [{ code: 227, name: 'x' }] })).toEqual([expect.stringContaining('is read by a record type')])
    expect(errorsOf({ ...base, codes: [{ code: 5, name: 'x' }, { code: 5, name: 'y' }] })).toEqual([expect.stringContaining('named twice')])
    expect(errorsOf({ ...base, codes: [{ code: 5, name: 'x\u202ey' }] })).toEqual([expect.stringContaining('name')])
    expect(errorsOf({ ...base, codes: [{ code: 2 ** 32, name: 'x' }] })).toEqual([expect.stringContaining('code')])
    expect(errorsOf({ ...base, codes: 'alpha' })).toEqual([expect.stringContaining('codes')])
    expect(errorsOf({ ...base, format: 'orivon-unread-codes/2' })).toEqual([expect.stringContaining('format')])
    expect(errorsOf({ ...base, extra: 1 })).toEqual([expect.stringContaining('unknown field')])
  })
})
