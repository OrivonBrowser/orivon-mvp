import { describe, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, setMode } from '../../../protocols/resolution/load-order.js'
import type { NameRecord } from '../../../protocols/resolution/records.js'
import { planWalk, recordTypeOf } from '../../../protocols/resolution/walk.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { buildSiteLoading } from '../site-loading.js'

/** The row of the Swarm package's reader: an installed row, in the places of the order a declaration's row starts in. */
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
const SWARM_ROWS = { [SWARM_ROW]: { type: 'bzz' as const, name: 'Swarm' } }
const withSwarm = [...DEFAULT_LOAD_ORDER.slice(0, 2), { id: SWARM_ROW, mode: 'on' as const }, ...DEFAULT_LOAD_ORDER.slice(2)]

const evidence = (candidates: NameEvidence['candidates'], content: NameEvidence['content'] = { source: 'live', cid: 'bafy', pointersVerified: true }): NameEvidence =>
  ({ content, loadedFrom: undefined, nameProven: true, line: 'n', rows: [], ...(candidates !== undefined && { candidates }) })

describe('buildSiteLoading', () => {
  it("carries the person's choice and the cross-check", () => {
    expect(buildSiteLoading({ from: SWARM_ROW, crossCheck: true }, withSwarm, evidence([]), SWARM_ROWS)).toEqual({ choice: SWARM_ROW, crossCheck: true, candidates: [], installed: SWARM_ROWS })
    expect(buildSiteLoading({ crossCheck: false }, DEFAULT_LOAD_ORDER, evidence(undefined))).toEqual({ choice: null, crossCheck: false, candidates: [] })
  })

  it('lists each row the name has a record for once, in the order the walk tries them, with what would stand behind its bytes', () => {
    const loading = buildSiteLoading({ crossCheck: false }, withSwarm, evidence([
      { row: 'ipfs-node', record: 'ipfs' },
      { row: SWARM_ROW, record: 'bzz' },
      { row: 'ipfs-node', record: 'ipfs' },
      { row: 'https', record: 'https' },
      { row: 'http', record: 'http' }
    ]), SWARM_ROWS)
    expect(loading.candidates).toEqual([
      { row: 'ipfs-node', record: 'ipfs', checks: 'verified', off: false },
      { row: SWARM_ROW, record: 'bzz', checks: 'verified', off: false },
      { row: 'https', record: 'https', checks: 'unchecked', off: false },
      { row: 'http', record: 'http', checks: 'unprotected', off: true },
      { row: 'ipfs-gateways', record: 'ipfs', checks: 'verified', off: false }
    ])
  })

  it('says a row is off when the order has it Off, and not when it is On or set to Ask', () => {
    const order = setMode(setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', 'off'), 'https', 'ask')
    const { candidates } = buildSiteLoading({ crossCheck: false }, order, evidence([{ row: 'ipfs-node', record: 'ipfs' }, { row: 'ipfs-gateways', record: 'ipfs' }, { row: 'https', record: 'https' }]))
    expect(candidates.map((candidate) => candidate.off)).toEqual([true, false, false])
  })

  it('checks a web server against the DDOC tree when the live mount is rooted in one', () => {
    const { candidates } = buildSiteLoading({ crossCheck: false }, DEFAULT_LOAD_ORDER, evidence([{ row: 'https', record: 'https' }, { row: 'http', record: 'http' }], { source: 'live', tree: 'a'.repeat(64), pointersVerified: true }))
    expect(candidates.map((candidate) => candidate.checks)).toEqual(['ddoc', 'ddoc'])
  })

  it('offers the Ask row of a record the walk loads, and an Off row of a type only that row loads', () => {
    const chain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
    const records: NameRecord[] = [{ type: 'contenthash', key: 'contenthash', pointer: { kind: 'ipfs', cid: 'bafy' }, provenance: chain }]
    const walked = planWalk(records, DEFAULT_LOAD_ORDER, { gathered: new Set(['ipfs-node', 'ipfs-gateways', 'https', 'http']) }).candidates
    expect(walked.map((candidate) => candidate.row)).toEqual(['ipfs-node'])
    const { candidates } = buildSiteLoading({ crossCheck: false }, DEFAULT_LOAD_ORDER, evidence(walked.map(({ row, record }) => ({ row, record: recordTypeOf(record) ?? record.type }))))
    expect(candidates.map(({ row, off }) => ({ row, off }))).toEqual([{ row: 'ipfs-node', off: false }, { row: 'ipfs-gateways', off: false }])
    const httpOnly = buildSiteLoading({ crossCheck: false }, DEFAULT_LOAD_ORDER, { ...evidence([]), recordTypes: ['http'] })
    expect(httpOnly.candidates).toEqual([{ row: 'http', record: 'http', checks: 'unprotected', off: true }])
  })

  it('offers a row an installed integration brought with its name and type, the Off one by what it loads', () => {
    const MIRROR = 'https://source.example#mirror'
    const installed = { [MIRROR]: { type: 'ipfs' as const, name: 'Example mirror' }, 'https://source.example#other': { type: 'arw' as const, name: 'Other' } }
    const order = [...DEFAULT_LOAD_ORDER.slice(0, 4), { id: MIRROR, mode: 'off' as const }, ...DEFAULT_LOAD_ORDER.slice(4)]
    const loading = buildSiteLoading({ from: MIRROR, crossCheck: false }, order, evidence([{ row: 'ipfs-gateways', record: 'ipfs' }]), installed)
    expect(loading.candidates.map(({ row, off }) => ({ row, off }))).toEqual([{ row: 'ipfs-gateways', off: false }, { row: 'ipfs-node', off: false }, { row: MIRROR, off: true }])
    expect(loading.installed).toEqual({ [MIRROR]: installed[MIRROR] })
  })

  it('names no installed row when none is among the candidates or the choice', () => {
    const loading = buildSiteLoading({ crossCheck: false }, DEFAULT_LOAD_ORDER, evidence([{ row: 'ipfs-node', record: 'ipfs' }]), { 'https://source.example#mirror': { type: 'ipfs', name: 'Example mirror' } })
    expect(loading.installed).toBeUndefined()
  })
})
