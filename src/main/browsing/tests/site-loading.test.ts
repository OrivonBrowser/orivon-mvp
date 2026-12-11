import { describe, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, setMode } from '../../../protocols/resolution/load-order.js'
import type { NameRecord } from '../../../protocols/resolution/records.js'
import { planWalk, recordTypeOf } from '../../../protocols/resolution/walk.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { buildSiteLoading } from '../site-loading.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID as IPFS_GATEWAYS, IPFS_INSTALLED_ROWS, NODE_ROW_ID as IPFS_NODE } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { ipfsContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

/** The rows of the Swarm and IPFS packages' readers: installed rows, in the places of the order a declaration's row starts in. */
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
const SWARM_ROWS = { [SWARM_ROW]: { type: 'bzz' as const, name: 'Swarm' } }
const withSwarm = [...DEFAULT_WITH_IPFS.slice(0, 2), { id: SWARM_ROW, mode: 'on' as const }, ...DEFAULT_WITH_IPFS.slice(2)]
const PACKAGE_ROWS = { ...IPFS_INSTALLED_ROWS, ...SWARM_ROWS }

const evidence = (candidates: NameEvidence['candidates'], content: NameEvidence['content'] = { source: 'live', cid: 'bafy', pointersVerified: true }): NameEvidence =>
  ({ content, loadedFrom: undefined, nameProven: true, line: 'n', rows: [], ...(candidates !== undefined && { candidates }) })

describe('buildSiteLoading', () => {
  it("carries the person's choice and the cross-check", () => {
    expect(buildSiteLoading({ from: SWARM_ROW, crossCheck: true }, withSwarm, evidence([]), SWARM_ROWS)).toEqual({ choice: SWARM_ROW, crossCheck: true, candidates: [], installed: SWARM_ROWS })
    expect(buildSiteLoading({ crossCheck: false }, DEFAULT_LOAD_ORDER, evidence(undefined))).toEqual({ choice: null, crossCheck: false, candidates: [] })
  })

  it('lists each row the name has a record for once, in the order the walk tries them, with what would stand behind its bytes', () => {
    const loading = buildSiteLoading({ crossCheck: false }, withSwarm, evidence([
      { row: IPFS_NODE, record: 'ipfs' },
      { row: SWARM_ROW, record: 'bzz' },
      { row: IPFS_NODE, record: 'ipfs' },
      { row: 'https', record: 'https' },
      { row: 'http', record: 'http' }
    ]), PACKAGE_ROWS)
    expect(loading.candidates).toEqual([
      { row: IPFS_NODE, record: 'ipfs', checks: 'verified', off: false },
      { row: SWARM_ROW, record: 'bzz', checks: 'verified', off: false },
      { row: 'https', record: 'https', checks: 'unchecked', off: false },
      { row: 'http', record: 'http', checks: 'unprotected', off: true },
      { row: IPFS_GATEWAYS, record: 'ipfs', checks: 'verified', off: false }
    ])
  })

  it('says a row is off when the order has it Off, and not when it is On or set to Ask', () => {
    const order = setMode(setMode(DEFAULT_WITH_IPFS, IPFS_NODE, 'off'), 'https', 'ask')
    const { candidates } = buildSiteLoading({ crossCheck: false }, order, evidence([{ row: IPFS_NODE, record: 'ipfs' }, { row: IPFS_GATEWAYS, record: 'ipfs' }, { row: 'https', record: 'https' }]))
    expect(candidates.map((candidate) => candidate.off)).toEqual([true, false, false])
  })

  it('checks a web server against the DDOC tree when the live mount is rooted in one', () => {
    const { candidates } = buildSiteLoading({ crossCheck: false }, DEFAULT_LOAD_ORDER, evidence([{ row: 'https', record: 'https' }, { row: 'http', record: 'http' }], { source: 'live', tree: 'a'.repeat(64), pointersVerified: true }))
    expect(candidates.map((candidate) => candidate.checks)).toEqual(['ddoc', 'ddoc'])
  })

  it('offers the Ask row of a record the walk loads, and an Off row of a type only that row loads', () => {
    const chain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
    const records: NameRecord[] = [{ type: 'contenthash', key: 'contenthash', pointer: ipfsContent('bafy'), provenance: chain }]
    const walked = planWalk(records, DEFAULT_WITH_IPFS, { gathered: new Set([IPFS_NODE, IPFS_GATEWAYS, 'https', 'http']), installed: IPFS_INSTALLED_ROWS }).candidates
    expect(walked.map((candidate) => candidate.row)).toEqual([IPFS_NODE])
    const { candidates } = buildSiteLoading({ crossCheck: false }, DEFAULT_WITH_IPFS, evidence(walked.map(({ row, record }) => ({ row, record: recordTypeOf(record) ?? record.type }))), IPFS_INSTALLED_ROWS)
    expect(candidates.map(({ row, off }) => ({ row, off }))).toEqual([{ row: IPFS_NODE, off: false }, { row: IPFS_GATEWAYS, off: false }])
    const httpOnly = buildSiteLoading({ crossCheck: false }, DEFAULT_WITH_IPFS, { ...evidence([]), recordTypes: ['http'] }, IPFS_INSTALLED_ROWS)
    expect(httpOnly.candidates).toEqual([{ row: 'http', record: 'http', checks: 'unprotected', off: true }])
  })

  it('offers a row an installed integration brought with its name and type, the Off one by what it loads', () => {
    const MIRROR = 'https://source.example#mirror'
    const installed = { [MIRROR]: { type: 'ipfs' as const, name: 'Example mirror' }, 'https://source.example#other': { type: 'arw' as const, name: 'Other' } }
    const order = [...DEFAULT_WITH_IPFS.slice(0, 3), { id: MIRROR, mode: 'off' as const }, ...DEFAULT_WITH_IPFS.slice(3)]
    const loading = buildSiteLoading({ from: MIRROR, crossCheck: false }, order, evidence([{ row: IPFS_GATEWAYS, record: 'ipfs' }]), { ...IPFS_INSTALLED_ROWS, ...installed })
    expect(loading.candidates.map(({ row, off }) => ({ row, off }))).toEqual([{ row: IPFS_GATEWAYS, off: false }, { row: IPFS_NODE, off: false }, { row: MIRROR, off: true }])
    expect(loading.installed).toEqual({ [IPFS_GATEWAYS]: IPFS_INSTALLED_ROWS[IPFS_GATEWAYS], [IPFS_NODE]: IPFS_INSTALLED_ROWS[IPFS_NODE], [MIRROR]: installed[MIRROR] })
  })

  it('names no installed row when none is among the candidates or the choice', () => {
    const loading = buildSiteLoading({ crossCheck: false }, DEFAULT_LOAD_ORDER, evidence([{ row: 'https', record: 'https' }]), { 'https://source.example#mirror': { type: 'ipfs', name: 'Example mirror' } })
    expect(loading.installed).toBeUndefined()
  })
})
