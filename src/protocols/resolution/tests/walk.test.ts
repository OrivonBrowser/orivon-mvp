import { describe, expect, it } from 'vitest'
import { setMode } from '../load-order.js'
import type { LoadRow } from '../load-order.js'
import { unprovenSourceOf } from '../records.js'
import type { ContentPointer, NameRecord, Provenance, RecordType } from '../records.js'
import { HELD_TRANSPORTS, heldTransportOf, isCheckedSource, isHeldStep, planWalk, pointerKey, recordTypeOf, subDeadlineMs } from '../walk.js'
import type { WalkOptions } from '../walk.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID as IPFS_GATEWAYS, IPFS_INSTALLED_ROWS, NODE_ROW_ID as IPFS_NODE, withIpfsRows } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { arweaveContent, dnslinkName, ethfsFile, ipfsContent, ipnsKey, magnetContent, swarmContent } from './content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER_CID = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
const ALL_ROWS: WalkOptions = { gathered: new Set([IPFS_NODE, IPFS_GATEWAYS, 'https', 'http']), installed: IPFS_INSTALLED_ROWS }
const CHAIN: Provenance = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }

const ipfs = (cid = CID): ContentPointer => ipfsContent(cid)
const contenthash = (pointer: ContentPointer = ipfs(), provenance: Provenance = CHAIN): NameRecord => ({ type: 'contenthash', key: 'contenthash', pointer, provenance })
const record = (type: RecordType, pointer: ContentPointer): NameRecord => ({ type, key: `content.${type}`, pointer, provenance: CHAIN })
const swarm: ContentPointer = swarmContent('bzzcid')
const ethfs: ContentPointer = ethfsFile(`0x${'ab'.repeat(20)}`)
const web3: ContentPointer = { kind: 'web3', address: `0x${'ab'.repeat(20)}`, chain: 'eth' }
/** The row of the Swarm package, an installed-style row, and the order a profile holds it in: among the first sources, after the IPFS node. */
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
const SWARM_INSTALLED = { [SWARM_ROW]: { type: 'bzz', name: 'Swarm node' } } as const
const WITH_SWARM: WalkOptions = { gathered: new Set([...ALL_ROWS.gathered, SWARM_ROW]), installed: { ...IPFS_INSTALLED_ROWS, ...SWARM_INSTALLED } }
const ORDER_WITH_SWARM: readonly LoadRow[] = DEFAULT_WITH_IPFS.flatMap((row) => row.id === IPFS_NODE ? [row, { id: SWARM_ROW, mode: 'on' as const }] : [row])
/** The row an installed integration brings for `ethfs` records, and the order a profile holds it in: among the first sources, after the IPFS node. */
const ETHFS_ROW = 'https://ethfs.example#eth@ethfs'
const WITH_ETHFS: WalkOptions = { gathered: new Set([...ALL_ROWS.gathered, ETHFS_ROW]), installed: { ...IPFS_INSTALLED_ROWS, [ETHFS_ROW]: { type: 'ethfs', name: 'EthFS' } } }
const orderWithEthfs = (mode: 'on' | 'ask' | 'off'): readonly LoadRow[] => DEFAULT_WITH_IPFS.flatMap((row) => row.id === IPFS_NODE ? [row, { id: ETHFS_ROW, mode }] : [row])
const url = (scheme: 'https' | 'http', host = 'example.com'): ContentPointer => ({ kind: 'url', scheme, url: `${scheme}://${host}/` })
const ddoc = (): NameRecord => ({ type: 'ddoc', key: 'content.ddoc', pointer: { kind: 'ddoc-root', bundleHash: `sha256:${'a'.repeat(64)}` }, provenance: CHAIN })

/** The plan as `try row`, `ask row` words, for tables. */
function words (records: readonly NameRecord[], order: readonly LoadRow[] = DEFAULT_WITH_IPFS, options: WalkOptions = ALL_ROWS): string[] {
  return planWalk(records, order, options).steps.map((step) => `${step.kind} ${step.row}`)
}

describe('recordTypeOf', () => {
  it.each([
    [contenthash(ipfs()), 'ipfs'],
    [contenthash(ipnsKey('k51')), 'ipfs'],
    [contenthash(dnslinkName('example.com')), 'ipfs'],
    [contenthash(swarm), 'bzz'],
    [contenthash(arweaveContent('abc')), 'arw'],
    [contenthash(url('https')), 'https'],
    [contenthash(url('http')), 'http'],
    [contenthash(magnetContent('a'.repeat(40), 1)), 'magnet'],
    [contenthash({ kind: 'unsupported', protocol: 'skynet' }), undefined],
    [record('ipfs', ipfs()), 'ipfs'],
    [record('bzz', swarm), 'bzz'],
    [contenthash(ethfs), 'ethfs'],
    [record('ethfs', ethfs), 'ethfs'],
    [contenthash(web3), 'web3'],
    [record('web3', web3), 'web3'],
    [ddoc(), 'ddoc']
  ])('types %j as %s', (input, expected) => {
    expect(recordTypeOf(input)).toBe(expected)
  })
})

describe('pointerKey', () => {
  it('is equal for one pointer and differs for another', () => {
    expect(pointerKey(ipfs())).toBe(pointerKey(ipfs()))
    expect(pointerKey(ipfs())).not.toBe(pointerKey(ipfs(OTHER_CID)))
    expect(pointerKey(ipfs())).not.toBe(pointerKey(swarm))
    expect(pointerKey(ethfs)).toBe(pointerKey(ethfsFile(`0x${'ab'.repeat(20)}`)))
    expect(pointerKey(ethfs)).not.toBe(pointerKey(ethfsFile(`0x${'cd'.repeat(20)}`)))
    expect(pointerKey(web3)).toBe(pointerKey({ kind: 'web3', address: `0x${'ab'.repeat(20)}`, chain: 'eth' }))
    expect(pointerKey(web3)).not.toBe(pointerKey({ ...web3, chain: 'es-m' }))
    expect(pointerKey(web3)).not.toBe(pointerKey({ kind: 'web3', address: `0x${'cd'.repeat(20)}`, chain: 'eth' }))
  })

  it('keys a DNSLink pointer on its target when it has one', () => {
    const withTarget = (target: string): ContentPointer => (dnslinkName('example.com', target) as ContentPointer)
    expect(pointerKey(withTarget('/ipfs/a'))).not.toBe(pointerKey(withTarget('/ipfs/b')))
    expect(pointerKey(withTarget('/ipfs/a'))).not.toBe(pointerKey(dnslinkName('example.com')))
  })
})

describe('planWalk', () => {
  it('tries the node, then stops at the gateways, for a default IPFS contenthash', () => {
    expect(words([contenthash()])).toEqual([`try ${IPFS_NODE}`, `ask ${IPFS_GATEWAYS}`])
  })

  it('tries the gateways alone under the gateways-only order', () => {
    expect(words([contenthash()], withIpfsRows(DEFAULT_WITH_IPFS, 'gateways'))).toEqual([`try ${IPFS_GATEWAYS}`])
  })

  it('walks an IPFS contenthash and a Swarm record through their rows, asking last', () => {
    expect(words([contenthash(), record('bzz', swarm)], ORDER_WITH_SWARM, WITH_SWARM)).toEqual([`try ${IPFS_NODE}`, `try ${SWARM_ROW}`, `ask ${IPFS_GATEWAYS}`])
    expect(words([contenthash(), record('bzz', swarm)])).toEqual([`try ${IPFS_NODE}`, `ask ${IPFS_GATEWAYS}`])
  })

  it('walks an EthFS contenthash and an EthFS record through the EthFS row alone', () => {
    expect(words([contenthash(ethfs)], orderWithEthfs('on'), WITH_ETHFS)).toEqual([`try ${ETHFS_ROW}`])
    expect(words([record('ethfs', ethfs)], orderWithEthfs('on'), WITH_ETHFS)).toEqual([`try ${ETHFS_ROW}`])
    expect(words([contenthash(ethfs)], DEFAULT_WITH_IPFS, ALL_ROWS)).toEqual([])
  })

  it('asks before an EthFS file when its row is set to Ask, and skips it when the row is Off', () => {
    expect(words([record('ethfs', ethfs)], setMode(orderWithEthfs('on'), ETHFS_ROW, 'ask'), WITH_ETHFS)).toEqual([`ask ${ETHFS_ROW}`])
    expect(words([record('ethfs', ethfs)], setMode(orderWithEthfs('on'), ETHFS_ROW, 'off'), WITH_ETHFS)).toEqual([])
  })

  it('drops the owner record when the owner row is Off, and keeps the other ipfs record', () => {
    const order = setMode(DEFAULT_WITH_IPFS, 'owner', 'off')
    expect(words([contenthash(ipfs(OTHER_CID))], order)).toEqual([])
    const plan = planWalk([contenthash(ipfs(OTHER_CID)), record('ipfs', ipfs())], order, ALL_ROWS)
    expect(plan.steps.map((step) => step.kind === 'try' ? `try ${step.row} ${step.record.key ?? ''}` : `ask ${step.row}`)).toEqual([`try ${IPFS_NODE} content.ipfs`, `ask ${IPFS_GATEWAYS}`])
  })

  it('walks an address whatever the owner mode is', () => {
    const address = contenthash(ipfs(), { via: 'address' })
    expect(words([address], setMode(DEFAULT_WITH_IPFS, 'owner', 'off'))).toEqual([`try ${IPFS_NODE}`, `ask ${IPFS_GATEWAYS}`])
  })

  it('expands the owner record at the owner row, and tries other records at their own rows', () => {
    const order = [{ id: IPFS_NODE, mode: 'on' }, { id: 'owner', mode: 'on' }, { id: IPFS_GATEWAYS, mode: 'on' }, { id: 'https', mode: 'on' }, { id: 'http', mode: 'off' }] as const
    const plan = planWalk([contenthash(ipfs(OTHER_CID)), record('ipfs', ipfs())], order, ALL_ROWS)
    expect(plan.steps.map((step) => step.kind === 'try' ? `${step.row} ${step.record.key}` : 'ask')).toEqual([
      `${IPFS_NODE} content.ipfs`, `${IPFS_NODE} contenthash`, `${IPFS_GATEWAYS} contenthash`, `${IPFS_GATEWAYS} content.ipfs`
    ])
  })

  it('tries a consented row first, as On', () => {
    expect(words([contenthash()], DEFAULT_WITH_IPFS, { ...ALL_ROWS, consented: new Set([IPFS_GATEWAYS]) })).toEqual([`try ${IPFS_GATEWAYS}`, `try ${IPFS_NODE}`])
  })

  it('puts a preferred row first even when it is Off in the table', () => {
    const records = [contenthash(), record('https', url('https'))]
    expect(words(records, setMode(DEFAULT_WITH_IPFS, 'https', 'off'), { ...ALL_ROWS, prefer: 'https' })).toEqual(['try https', `try ${IPFS_NODE}`, `ask ${IPFS_GATEWAYS}`])
  })

  it('skips an Off row such as HTTP', () => {
    expect(words([record('http', url('http'))])).toEqual([])
    expect(words([record('http', url('http'))], setMode(DEFAULT_WITH_IPFS, 'http', 'on'))).toEqual(['try http'])
  })

  it('skips a row with no source', () => {
    expect(words([contenthash()], ORDER_WITH_SWARM, { gathered: new Set([SWARM_ROW]), installed: SWARM_INSTALLED })).toEqual([])
  })

  it('gives an empty plan with no candidates for records no row gathers', () => {
    const plan = planWalk([record('arw', arweaveContent('a')), record('magnet', magnetContent('a'.repeat(40), 1)), record('link', { kind: 'link', url: 'https://x.example/' })], DEFAULT_WITH_IPFS, ALL_ROWS)
    expect(plan).toEqual({ steps: [], candidates: [] })
  })

  it('never tries or offers a ddoc record', () => {
    const plan = planWalk([ddoc()], setMode(DEFAULT_WITH_IPFS, 'http', 'on'), ALL_ROWS)
    expect(plan).toEqual({ steps: [], candidates: [] })
  })

  it('tries one pointer once per row, whichever records name it', () => {
    const plan = planWalk([contenthash(), record('ipfs', ipfs())], DEFAULT_WITH_IPFS, ALL_ROWS)
    expect(plan.steps.map((step) => `${step.kind} ${step.row}`)).toEqual([`try ${IPFS_NODE}`, `ask ${IPFS_GATEWAYS}`])
    const ask = plan.steps[1]
    expect(ask?.kind === 'ask' ? ask.records.length : 0).toBe(1)
  })

  it('keeps only the first record of the type asked for', () => {
    const records = [record('ipfs', ipfs(OTHER_CID)), record('ipfs', ipfs()), record('bzz', swarm)]
    const plan = planWalk(records, DEFAULT_WITH_IPFS, { ...ALL_ROWS, only: 'ipfs' })
    expect(plan.steps.map((step) => step.kind === 'try' ? pointerKey(step.record.pointer) : 'ask')).toEqual([pointerKey(ipfs(OTHER_CID)), 'ask'])
    expect(planWalk([record('bzz', swarm)], DEFAULT_WITH_IPFS, { ...ALL_ROWS, only: 'ipfs' }).steps).toEqual([])
  })

  it('keeps the owner\'s contenthash for contenthash and the text record for its own type, whatever each names', () => {
    const records = [contenthash(ipfs(OTHER_CID)), record('ipfs', ipfs())]
    const keptBy = (only: RecordType): string[] => planWalk(records, DEFAULT_WITH_IPFS, { ...ALL_ROWS, only }).steps.map((step) => step.kind === 'try' ? pointerKey(step.record.pointer) : 'ask')
    expect(keptBy('contenthash')).toEqual([pointerKey(ipfs(OTHER_CID)), 'ask'])
    expect(keptBy('ipfs')).toEqual([pointerKey(ipfs(CID)), 'ask'])
    expect(planWalk([record('ipfs', ipfs())], DEFAULT_WITH_IPFS, { ...ALL_ROWS, only: 'contenthash' }).steps).toEqual([])
  })

  it('walks two address records of one type in record order on each row', () => {
    const first = contenthash(ipfs(), { via: 'address' })
    const second: NameRecord = { type: 'ipfs', key: 'dnslink', pointer: ipfs(OTHER_CID), provenance: { via: 'address' } }
    const order = setMode(DEFAULT_WITH_IPFS, IPFS_GATEWAYS, 'on')
    const triesOf = (rows: readonly LoadRow[]): string[] => planWalk([first, second], rows, ALL_ROWS).steps.map((step) => step.kind === 'try' ? `${step.row} ${pointerKey(step.record.pointer)}` : 'ask')
    const expected = [`${IPFS_NODE} ${pointerKey(ipfs(CID))}`, `${IPFS_NODE} ${pointerKey(ipfs(OTHER_CID))}`, `${IPFS_GATEWAYS} ${pointerKey(ipfs(CID))}`, `${IPFS_GATEWAYS} ${pointerKey(ipfs(OTHER_CID))}`]
    expect(triesOf(order)).toEqual(expected)
    expect(triesOf(setMode(order, 'owner', 'off'))).toEqual(expected)
  })

  it('marks an https or http try unchecked unless the name has a ddoc record', () => {
    const server = record('https', url('https'))
    const checkedOf = (records: readonly NameRecord[]): (boolean | undefined)[] => planWalk(records, DEFAULT_WITH_IPFS, ALL_ROWS).steps.map((step) => step.kind === 'try' ? step.checked : undefined)
    expect(checkedOf([server])).toEqual([false])
    expect(checkedOf([server, ddoc()])).toEqual([true])
    expect(checkedOf([contenthash(), server])).toEqual([true, undefined])
    expect(planWalk([contenthash(), server], setMode(DEFAULT_WITH_IPFS, IPFS_GATEWAYS, 'off'), ALL_ROWS).steps.map((step) => step.kind === 'try' && step.checked)).toEqual([true, false])
  })

  it('lists the pairs past an Ask row as candidates, and not the Ask row itself', () => {
    const plan = planWalk([contenthash(), record('https', url('https'))], DEFAULT_WITH_IPFS, ALL_ROWS)
    expect(plan.steps.map((step) => step.kind)).toEqual(['try', 'ask'])
    expect(plan.candidates.map((candidate) => candidate.row)).toEqual([IPFS_NODE, 'https'])
  })

  it('leaves an Ask row with nothing to offer out of the plan', () => {
    expect(words([record('https', url('https'))])).toEqual(['try https'])
  })
})

describe('planWalk, with a source an installed integration brought', () => {
  const FAST = 'https://fast.example#gateway'
  const BEE = 'https://bee.example#swarm'
  const installed = { ...IPFS_INSTALLED_ROWS, [FAST]: { type: 'ipfs', name: 'Fast gateway' }, [BEE]: { type: 'bzz', name: 'Bee' }, [SWARM_ROW]: { type: 'bzz', name: 'Swarm node' } } as const
  const order = (mode: 'on' | 'ask' | 'off', gateways: 'on' | 'ask' | 'off' = 'ask'): readonly LoadRow[] => [
    { id: 'owner', mode: 'on' }, { id: IPFS_NODE, mode: 'on' }, { id: SWARM_ROW, mode: 'on' }, { id: IPFS_GATEWAYS, mode: gateways }, { id: FAST, mode }, { id: BEE, mode }, { id: 'https', mode: 'on' }, { id: 'http', mode: 'off' }
  ]
  const options: WalkOptions = { gathered: new Set([...ALL_ROWS.gathered, FAST, BEE, SWARM_ROW]), installed }

  it('tries a row below the last IPFS row after the rows above it, and only for the records of its type', () => {
    expect(words([contenthash(), record('bzz', swarm)], order('on', 'on'), options)).toEqual([`try ${IPFS_NODE}`, `try ${IPFS_GATEWAYS}`, `try ${FAST}`, `try ${SWARM_ROW}`, `try ${BEE}`])
    expect(words([contenthash()], order('on', 'on'), options)).toEqual([`try ${IPFS_NODE}`, `try ${IPFS_GATEWAYS}`, `try ${FAST}`])
  })

  it('stops at an Ask row above it for a record of the name\'s own, so the row is reached when the person moves it up or turns the Ask row Off', () => {
    expect(words([record('ipfs', ipfs())], order('on'), options)).toEqual([`try ${IPFS_NODE}`, `ask ${IPFS_GATEWAYS}`])
    expect(words([record('ipfs', ipfs())], order('on', 'off'), options)).toEqual([`try ${IPFS_NODE}`, `try ${FAST}`])
  })

  it('asks at the row itself when it is set to Ask, and skips it when it is Off', () => {
    expect(words([contenthash()], order('ask', 'off'), options)).toEqual([`try ${IPFS_NODE}`, `ask ${FAST}`])
    expect(words([contenthash()], order('off', 'off'), options)).toEqual([`try ${IPFS_NODE}`])
  })

  it('skips a row in the order that no source loads for, or that nothing says the type of', () => {
    expect(words([contenthash()], order('on', 'on'), { gathered: ALL_ROWS.gathered, installed })).toEqual([`try ${IPFS_NODE}`, `try ${IPFS_GATEWAYS}`])
    expect(words([contenthash()], order('on', 'on'), { gathered: options.gathered, installed: IPFS_INSTALLED_ROWS })).toEqual([`try ${IPFS_NODE}`, `try ${IPFS_GATEWAYS}`])
  })

  it('lists a row the site would be tried through as a candidate, and tries the same value on it as on the rows above', () => {
    const plan = planWalk([contenthash(), record('ipfs', ipfs())], order('on', 'on'), options)
    expect(plan.candidates.map((candidate) => candidate.row)).toEqual([IPFS_NODE, IPFS_GATEWAYS, FAST])
  })

  it('loads the owner\'s record through it when the owner row is On, and never when it is Off', () => {
    expect(words([contenthash(ipfs(OTHER_CID))], setMode(order('on', 'on'), 'owner', 'off'), options)).toEqual([])
  })
})

describe('planWalk, for the values of a DNS name\'s DNSLink', () => {
  const dnslink = (type: RecordType, target: string): NameRecord => ({ type, key: 'dnslink', pointer: dnslinkName('docs.example', target), provenance: { via: 'address' } })
  const A = dnslink('contenthash', `/ipfs/${CID}`)
  const B = dnslink('ipfs', `/ipfs/${OTHER_CID}`)
  const ARW = dnslink('arw', `/arw/${'a'.repeat(43)}`)
  const MAGNET = dnslink('magnet', `/magnet/urn:btih:${'0a'.repeat(20)}`)
  const ANCHOR: NameRecord = { type: 'ddoc', key: 'ddoc-txt', pointer: { kind: 'ddoc-root', bundleHash: `sha256:${'c'.repeat(64)}` }, provenance: { via: 'dns', domain: 'docs.example' } }
  const targets = (records: readonly NameRecord[], order: readonly LoadRow[] = DEFAULT_WITH_IPFS, options: WalkOptions = ALL_ROWS): string[] =>
    planWalk(records, order, options).steps.map((step) => step.kind === 'try' ? `try ${step.row} ${(step.record.pointer as { target: string }).target.slice(-6)}` : `ask ${step.row}`)

  it('tries each value on the node in order, then stops at the gateways, on the default order', () => {
    expect(targets([A, B])).toEqual([`try ${IPFS_NODE} ${CID.slice(-6)}`, `try ${IPFS_NODE} ${OTHER_CID.slice(-6)}`, `ask ${IPFS_GATEWAYS}`])
  })

  it('tries each value on the gateways alone under the gateways-only order', () => {
    expect(targets([A, B], withIpfsRows(DEFAULT_WITH_IPFS, 'gateways'))).toEqual([`try ${IPFS_GATEWAYS} ${CID.slice(-6)}`, `try ${IPFS_GATEWAYS} ${OTHER_CID.slice(-6)}`])
  })

  it('tries the IPFS values and skips an Arweave and a torrent value no row loads', () => {
    expect(targets([ARW, A, MAGNET, B])).toEqual([`try ${IPFS_NODE} ${CID.slice(-6)}`, `try ${IPFS_NODE} ${OTHER_CID.slice(-6)}`, `ask ${IPFS_GATEWAYS}`])
  })

  it('plans nothing for a name with only Arweave and torrent values', () => {
    const plan = planWalk([ARW, MAGNET], DEFAULT_WITH_IPFS, ALL_ROWS)
    expect(plan.steps).toEqual([])
    expect(plan.candidates).toEqual([])
  })

  it('keeps the first value only when asked for the type of the Site Owner Default', () => {
    expect(targets([A, B], DEFAULT_WITH_IPFS, { ...ALL_ROWS, only: 'contenthash' })).toEqual([`try ${IPFS_NODE} ${CID.slice(-6)}`, `ask ${IPFS_GATEWAYS}`])
    expect(targets([A, B], DEFAULT_WITH_IPFS, { ...ALL_ROWS, only: 'ipfs' })).toEqual([`try ${IPFS_NODE} ${OTHER_CID.slice(-6)}`, `ask ${IPFS_GATEWAYS}`])
  })

  it('never tries a ddoc record from the domain, nor lists it as a candidate', () => {
    const plan = planWalk([A, B, ANCHOR], DEFAULT_WITH_IPFS, ALL_ROWS)
    expect(plan.steps.some((step) => step.kind === 'try' && step.record.type === 'ddoc')).toBe(false)
    expect(plan.candidates.some((candidate) => candidate.record.type === 'ddoc')).toBe(false)
    expect(targets([A, B, ANCHOR])).toEqual(targets([A, B]))
    expect(planWalk([ANCHOR], DEFAULT_WITH_IPFS, ALL_ROWS).steps).toEqual([])
  })

  it('tries two values naming the same content once each, by their value', () => {
    const same = dnslink('ipfs', `/ipns/docs.example`)
    expect(planWalk([A, same, same], DEFAULT_WITH_IPFS, ALL_ROWS).candidates.map((candidate) => candidate.row)).toEqual([IPFS_NODE, IPFS_NODE])
  })
})

describe('subDeadlineMs', () => {
  it('gives the last attempt the remainder', () => {
    expect(subDeadlineMs(9_000, 1)).toBe(9_000)
    expect(subDeadlineMs(9_000, 0)).toBe(9_000)
  })

  it('shares the remainder between the attempts left', () => {
    expect(subDeadlineMs(9_000, 3)).toBe(3_000)
    expect(subDeadlineMs(6_000, 2)).toBe(3_000)
  })

  it('never goes below zero', () => {
    expect(subDeadlineMs(-5, 2)).toBe(0)
  })
})

describe('what no check can vouch for: a record an Ethereum node said without proving it', () => {
  const NODE: Provenance = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'n1', provider: 'dRPC', proven: false } }
  const fromNode = (pointer: ContentPointer = ipfs()): NameRecord => contenthash(pointer, NODE)
  const step = (records: readonly NameRecord[]): Extract<ReturnType<typeof planWalk>['steps'][number], { kind: 'try' }> => {
    const found = planWalk(records, DEFAULT_WITH_IPFS, ALL_ROWS).steps.find((each) => each.kind === 'try')
    if (found?.kind !== 'try') throw new Error('no try step')
    return found
  }

  it('names the node a record came from only when that node did not prove its answer', () => {
    expect(unprovenSourceOf(NODE)).toBe('dRPC')
    for (const proved of [CHAIN, { via: 'address' } as Provenance, { via: 'dns', domain: 'example.com' } as Provenance, { via: 'fixture' } as Provenance]) expect(unprovenSourceOf(proved)).toBeUndefined()
  })

  it('names the installed resolver a record came from when it did not say it proved the name', () => {
    const SAID: Provenance = { via: 'integration', provider: 'Fixture names', proven: false }
    expect(unprovenSourceOf(SAID)).toBe('Fixture names')
    expect(step([contenthash(ipfs(), SAID)])).toMatchObject({ row: IPFS_NODE, checked: false, unprovenBy: 'Fixture names' })
    expect(heldTransportOf(step([contenthash(ipfs(), SAID)]))).toBe('node')
  })

  it('names no installed resolver for a record it said it proved, and checks the step as it does a node\'s proven one', () => {
    const PROVED: Provenance = { via: 'integration', provider: 'Fixture names', proven: true, block: 18_000_000 }
    expect(unprovenSourceOf(PROVED)).toBeUndefined()
    expect(step([contenthash(ipfs(), PROVED)])).toMatchObject({ row: IPFS_NODE, checked: true })
    expect(step([contenthash(ipfs(), PROVED)])).not.toHaveProperty('unprovenBy')
    expect(heldTransportOf(step([contenthash(ipfs(), PROVED)]))).toBeUndefined()
  })

  it('makes the step unchecked, whatever the row and whatever else the name has, and keeps the node on it', () => {
    expect(step([fromNode()])).toMatchObject({ row: IPFS_NODE, checked: false, unprovenBy: 'dRPC' })
    expect(step([contenthash()])).toMatchObject({ row: IPFS_NODE, checked: true })
    expect(step([contenthash()])).not.toHaveProperty('unprovenBy')
    const web = planWalk([record('https', url('https')), ddoc()], DEFAULT_WITH_IPFS, ALL_ROWS).steps.find((each) => each.kind === 'try')
    expect(web).toMatchObject({ row: 'https', checked: true })
    const unprovenWeb = planWalk([{ ...record('https', url('https')), provenance: NODE }, ddoc()], DEFAULT_WITH_IPFS, ALL_ROWS).steps.find((each) => each.kind === 'try')
    expect(unprovenWeb).toMatchObject({ row: 'https', checked: false, unprovenBy: 'dRPC' })
  })

  it('leaves a name read from DNS, and a fixed address, as they were', () => {
    expect(step([contenthash(ipfs(), { via: 'address' })]).checked).toBe(true)
    expect(isCheckedSource('ipfs', false, contenthash(ipfs(), { via: 'dns', domain: 'example.com' }))).toBe(true)
    expect(isCheckedSource('https', false)).toBe(false)
    expect(isCheckedSource('https', true)).toBe(true)
  })

  it('is held over the node transport, which an https or http hold does not stop', () => {
    expect(HELD_TRANSPORTS).toEqual(['https', 'http', 'node'])
    const unproven = step([fromNode()])
    expect(heldTransportOf(unproven)).toBe('node')
    expect(isHeldStep(unproven, ['node'])).toBe(true)
    expect(isHeldStep(unproven, ['https', 'http'])).toBe(false)
    expect(isHeldStep(unproven, [])).toBe(false)
    expect(isHeldStep(unproven)).toBe(false)
  })

  it('is held over the node when the web server it named is also unchecked, so one question is asked', () => {
    const web = planWalk([{ ...record('https', url('https')), provenance: NODE }], DEFAULT_WITH_IPFS, ALL_ROWS).steps.find((each) => each.kind === 'try')
    if (web?.kind !== 'try') throw new Error('no try step')
    expect(heldTransportOf(web)).toBe('node')
    expect(isHeldStep(web, ['https'])).toBe(false)
    expect(isHeldStep(web, ['node'])).toBe(true)
  })

  it('has no transport for a step that is checked', () => {
    expect(heldTransportOf(step([contenthash()]))).toBeUndefined()
  })

  it('is held over https for the row an integration declared for a record nothing can check, whatever the row is called', () => {
    const declared = 'https://reader.example#reader@web3'
    const options: WalkOptions = { gathered: new Set([...ALL_ROWS.gathered, declared]), installed: { ...IPFS_INSTALLED_ROWS, [declared]: { type: 'web3', name: 'Reader' } } }
    const order: readonly LoadRow[] = [...DEFAULT_WITH_IPFS.slice(0, 5), { id: declared, mode: 'on' }, ...DEFAULT_WITH_IPFS.slice(5)]
    const found = planWalk([record('web3', web3)], order, options).steps.find((each) => each.kind === 'try')
    if (found?.kind !== 'try') throw new Error('no try step')
    expect(found).toMatchObject({ row: declared, checked: false })
    expect(heldTransportOf(found)).toBe('https')
    expect(isHeldStep(found, ['https'])).toBe(true)
    expect(isHeldStep(found, ['http'])).toBe(false)
  })
})
