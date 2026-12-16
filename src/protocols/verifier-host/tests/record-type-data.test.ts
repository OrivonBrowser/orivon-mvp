import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import dataGathering from '../../../standards/official/data-gathering-0-1.json'
import type { RecordTypeDefinition } from '../../../standards/record-type.js'
import { codeOrderOf, nodeRuleOf } from '../code-order.js'
import type { NodeRule } from '../code-order.js'
import { FIXTURE_WORDS, fixturePointer, fixtureOwnerOf } from '../fixture-resolver.js'
import { GATHER_RECORD_TYPES, LISTED_RECORD_TYPES, PAGE_SOURCE_RECORD_TYPES } from '../protocol.js'
import { refusalWords } from '../typed-address.js'
import type { InstalledRows, LoadRow } from '../../resolution/load-order.js'

/** A record type no build defines: its words, and a key codec, as a type's data gives them. */
const KEY_CODEC = 0x72
const fixtureType: Pick<RecordTypeDefinition, 'addressWords' | 'key'> = {
  addressWords: { refusal: 'a gopher id is eight letters', notAWord: 'a gopher id has no path', ofKey: 'a gopher key is looked up' },
  key: { spelling: 'key', codec: KEY_CODEC, base: 'base32', name: 'Gopher key' }
}
const KEY_ID = CID.createV1(KEY_CODEC, CID.parse('bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq').multihash).toString()

describe('the words a type\'s data gives a page that fetched a value by address', () => {
  it('tell a value that is not a word, a content id of the key codec, and any other value, in the words the type gives, and a type with none in the default sentence', () => {
    expect(refusalWords(fixtureType, 'gopher', 'a/b')).toBe('a gopher id has no path')
    expect(refusalWords(fixtureType, 'gopher', KEY_ID)).toBe('a gopher key is looked up')
    expect(refusalWords(fixtureType, 'gopher', 'notanid')).toBe('a gopher id is eight letters')
    expect(refusalWords({ addressWords: { refusal: 'one word for all' } }, 'plain', 'a/b')).toBe('one word for all')
    expect(refusalWords({ addressWords: { refusal: 'one word for all' } }, 'plain', KEY_ID)).toBe('one word for all')
    expect(refusalWords({}, 'plain', 'x')).toBe('a plain record is not content a fetch by address can read')
    expect(refusalWords(undefined, `${'q'.repeat(40)}`, 'x')).toBe(`a ${'q'.repeat(32)} record is not content a fetch by address can read`)
  })
})

describe('the record type lists the host takes from the data', () => {
  it('are the lists a page may fetch by address, a source that runs as a page may serve, and a name lists', () => {
    expect(GATHER_RECORD_TYPES).toEqual(['ipfs', 'bzz', 'arw', 'magnet'])
    expect(PAGE_SOURCE_RECORD_TYPES).toEqual(['arw', 'magnet'])
    expect(LISTED_RECORD_TYPES).toEqual(['ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'web3', 'https', 'http', 'ddoc'])
  })

  it('take a fixture name\'s contenthash in every default form of the types, and dnslink, and a name owner has no key to answer', () => {
    expect(FIXTURE_WORDS).toEqual(expect.arrayContaining(['ipfs', 'ipns', 'bzz', 'eth', 'dnslink']))
    expect(fixturePointer('ipfs://bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq')).toMatchObject({ kind: 'content', type: 'ipfs' })
    expect(fixturePointer(`ar://${'A'.repeat(43)}`)).toEqual({ kind: 'content', type: 'arw', identity: `arw:${'A'.repeat(43)}` })
    expect(fixturePointer(`web3://0x${'0a'.repeat(20)}`)).toMatchObject({ kind: 'web3', chain: 'eth' })
    expect(fixturePointer('dnslink://docs.example')).toMatchObject({ kind: 'dnslink', domain: 'docs.example' })
    expect(fixturePointer('gopher://x')).toBeUndefined()
    expect(fixturePointer('ipfs://')).toBeUndefined()
    expect(Object.keys(fixtureOwnerOf({ contenthash: 'ipns://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8' }))).toEqual(['owner'])
  })
})

describe('the record types a page may fetch by address', () => {
  it('are the types the data-gathering standard\'s fetch call takes', () => {
    const recordType = dataGathering.functions.fetch.args.find((arg) => arg.name === 'recordType')
    const values = (recordType?.type as { readonly values?: readonly string[] } | undefined)?.values
    expect([...(values ?? [])].sort()).toEqual([...GATHER_RECORD_TYPES].sort())
  })
})

describe('the node rule of the order a principal\'s code reads in, from a type\'s data', () => {
  const rules: Readonly<Record<string, NodeRule>> = { alpha: 'node', beta: 'node-only', gamma: 'none' }
  const ruleOf = (type: string): NodeRule => rules[type] ?? 'none'
  const installed: InstalledRows = {
    'a-node': { type: 'alpha', name: 'A node', reachesNode: true }, 'a-web': { type: 'alpha', name: 'A web' },
    'b-node': { type: 'beta', name: 'B node', reachesNode: true }, 'b-web': { type: 'beta', name: 'B web' },
    'c-web': { type: 'gamma', name: 'C web' }
  } as unknown as InstalledRows
  const order = (node: LoadRow['mode']): readonly LoadRow[] => [{ id: 'a-node', mode: node }, { id: 'a-web', mode: 'on' }, { id: 'b-node', mode: node }, { id: 'b-web', mode: 'on' }, { id: 'c-web', mode: 'on' }]
  const modes = (rows: readonly LoadRow[]): Record<string, string> => Object.fromEntries(rows.map((row) => [row.id, row.mode]))

  it('turns every other row Off while a node row is On, and leaves a type no reader checks as it is', () => {
    expect(modes(codeOrderOf(order('on'), installed, ruleOf))).toEqual({ 'a-node': 'on', 'a-web': 'off', 'b-node': 'on', 'b-web': 'off', 'c-web': 'on' })
  })

  it('turns a row that reads servers Off without a node row On only for a type read from a node alone', () => {
    expect(modes(codeOrderOf(order('off'), installed, ruleOf))).toEqual({ 'a-node': 'off', 'a-web': 'on', 'b-node': 'off', 'b-web': 'off', 'c-web': 'on' })
  })

  it('takes a type\'s rule from its data: a reader that checks and the one that is read from a node alone', () => {
    expect(['ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'gopher'].map(nodeRuleOf)).toEqual(['node', 'node-only', 'none', 'none', 'none', 'none'])
  })
})
