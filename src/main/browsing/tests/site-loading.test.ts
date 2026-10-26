import { describe, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, setMode } from '../../../protocols/resolution/load-order.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'
import { buildSiteLoading } from '../site-loading.js'

const evidence = (candidates: NameEvidence['candidates'], content: NameEvidence['content'] = { source: 'live', cid: 'bafy', pointersVerified: true }): NameEvidence =>
  ({ content, loadedFrom: undefined, nameProven: true, line: 'n', rows: [], ...(candidates !== undefined && { candidates }) })

describe('buildSiteLoading', () => {
  it("carries the person's choice and the cross-check", () => {
    expect(buildSiteLoading({ from: 'swarm-node', crossCheck: true }, DEFAULT_LOAD_ORDER, evidence([]))).toEqual({ choice: 'swarm-node', crossCheck: true, candidates: [] })
    expect(buildSiteLoading({ crossCheck: false }, DEFAULT_LOAD_ORDER, evidence(undefined))).toEqual({ choice: null, crossCheck: false, candidates: [] })
  })

  it('lists each row the name has a record for once, in the order the walk tries them, with what would stand behind its bytes', () => {
    const loading = buildSiteLoading({ crossCheck: false }, DEFAULT_LOAD_ORDER, evidence([
      { row: 'ipfs-node', record: 'ipfs' },
      { row: 'swarm-node', record: 'bzz' },
      { row: 'ipfs-node', record: 'ipfs' },
      { row: 'https', record: 'https' },
      { row: 'http', record: 'http' }
    ]))
    expect(loading.candidates).toEqual([
      { row: 'ipfs-node', record: 'ipfs', checks: 'verified', off: false },
      { row: 'swarm-node', record: 'bzz', checks: 'verified', off: false },
      { row: 'https', record: 'https', checks: 'unchecked', off: false },
      { row: 'http', record: 'http', checks: 'unprotected', off: true }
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
})
