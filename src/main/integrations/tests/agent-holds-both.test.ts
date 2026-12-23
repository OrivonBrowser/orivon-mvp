// The wallet beside the web, read by every judge from one verdict: the entry's switches, the pass at each start and the undo of an update let an AI agent keep and be given both, and take one of the two
// from any other type. Over the real definitions of the codes.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { plannedUses } from '../planned-uses.js'
import { refusedCodesNow, refusedNow, takenNow } from '../rules-at-write.js'
import { groupRowsOf } from '../use-groups.js'
import { standardsWith, withUses } from './plan-support.js'

const standards = standardsWith()
const BOTH = [{ code: 'ETH_0_1', optional: true }, { code: 'WEB_FETCH_0_1', optional: true }, { code: 'IPFS_0_1', optional: true }]
const agent = withUses<Integration>({ type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'index.html', panel: 'panel.html' }, ...BOTH)
const payment = withUses<Integration>({ type: 'payment', id: 'pay', name: 'Pay', legs: ['swap:ETH>USDC'], entry: 'pay.html' } as Integration, ...BOTH)
const rowsOf = (declaration: Integration) => [...groupRowsOf(declaration, plannedUses(declaration, standards), [], false, standards.view)].flatMap(([code, rows]) => rows.map((row) => ({ code, ...row })))

describe('an integration that would hold the wallet beside the web', () => {
  it('has a switch for every optional group of both when it is an AI agent', () => {
    const rows = rowsOf(agent)
    expect(new Set(rows.map((row) => row.code))).toEqual(new Set(['ETH_0_1', 'WEB_FETCH_0_1', 'IPFS_0_1']))
    expect(rows.filter((row) => !row.switchable || row.leftOff !== undefined)).toEqual([])
  })

  it('has no switch for what the rule leaves off when it is of another type', () => {
    expect(rowsOf(payment).filter((row) => row.leftOff !== undefined && !row.switchable).map((row) => row.code)).toContain('WEB_FETCH_0_1')
  })

  it('loses neither at a start or at the undo of an update when it is an AI agent, and is not written without one of them when it is not', () => {
    expect(takenNow(agent, plannedUses(agent, standards), standards.view)).toEqual([])
    expect(refusedNow(agent, standards, [])).toEqual([])
    expect([...refusedCodesNow(payment, standards)]).not.toEqual([])
    expect(refusedNow(payment, standards, [])).not.toEqual([])
  })
})
