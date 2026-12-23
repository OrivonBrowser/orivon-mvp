import { describe, expect, it } from 'vitest'
import { firstBeaconReach } from '../beacon-reach.js'
import { CUT_SHORT } from '../rpc-failover.js'
import type { LightClientReport } from '../protocol.js'

const A = 'https://a.beacon'
const B = 'https://b.beacon'
const SILENT = 'did not answer in time'

function reach (held = false, servers: readonly string[] = [A, B]): { it: ReturnType<typeof firstBeaconReach>, told: LightClientReport[] } {
  const told: LightClientReport[] = []
  return { told, it: firstBeaconReach(servers, held ? { consensusSilent: true } : {}, (message) => { told.push(message) }) }
}

describe('firstBeaconReach', () => {
  it('says the first is silent only once another has answered', () => {
    const r = reach()
    r.it.note(A, SILENT)
    r.it.note(B, 'could not be reached')
    expect(r.told).toEqual([])
    r.it.note(B, undefined)
    r.it.note(B, undefined)
    expect(r.told).toEqual([{ type: 'beacon-reach', silent: true }])
  })

  it('hears of an outrun first server after the one that answered it', () => {
    const r = reach()
    r.it.note(B, undefined)
    r.it.note(A, SILENT)
    expect(r.told).toEqual([{ type: 'beacon-reach', silent: true }])
  })

  it('takes a status as an answer', () => {
    const r = reach()
    r.it.note(A, 'answered 429')
    r.it.note(B, undefined)
    expect(r.told).toEqual([])
  })

  it('holds a remembered one back until it answers', () => {
    const r = reach(true)
    expect(r.it.heldBack(A)).toBe(true)
    expect(r.it.heldBack(B)).toBe(false)
    r.it.note(A, undefined)
    expect(r.it.heldBack(A)).toBe(false)
    expect(r.told).toEqual([{ type: 'beacon-reach', silent: false }])
  })

  it('tries a held one once, and keeps holding it when it gives nothing', async () => {
    const asked: string[] = []
    const r = reach(true)
    await r.it.tryAgain(async (url) => { asked.push(url); throw new Error('no') })
    expect(r.it.heldBack(A)).toBe(true)
    await r.it.tryAgain(async (url) => { asked.push(url); return new Response('{}') })
    expect(r.it.heldBack(A)).toBe(false)
    expect(asked).toEqual([`${A}/eth/v1/beacon/light_client/finality_update`, `${A}/eth/v1/beacon/light_client/finality_update`])
  })

  it('learns nothing of a server that is alone', async () => {
    const r = reach(true, [A])
    expect(r.it.heldBack(A)).toBe(false)
    r.it.note(A, SILENT)
    expect(r.told).toEqual([])
  })

  it('says the first is cut short once another gave a long answer whole, and a short one of its own takes nothing back', () => {
    const r = reach()
    r.it.note(A, CUT_SHORT)
    expect(r.told).toEqual([])
    r.it.note(B, undefined)
    r.it.arrivedWhole(B)
    r.it.note(A, undefined)
    r.it.arrivedWhole(B)
    expect(r.told).toEqual([{ type: 'beacon-reach', silent: false, cut: true }])
  })

  it('knows a network that cuts every server, and one that no longer does', () => {
    const r = reach()
    r.it.note(A, CUT_SHORT)
    expect(r.it.allCut()).toBe(false)
    r.it.note(B, CUT_SHORT)
    expect(r.it.allCut()).toBe(true)
    r.it.arrivedWhole(B)
    expect(r.it.allCut()).toBe(false)
    r.it.note(B, CUT_SHORT)
    r.it.networkBack()
    expect(r.it.allCut()).toBe(false)
  })

  it('takes a server that sent nothing beside one that was cut for cut too, only once a short answer came through', () => {
    const r = reach()
    r.it.note(B, SILENT)
    expect(r.it.mayBeCut()).toBe(false)
    r.it.note(A, CUT_SHORT)
    expect([r.it.mayBeCut(), r.it.allCut()]).toEqual([true, false])
    r.it.cutConfirmed()
    expect([r.it.mayBeCut(), r.it.allCut()]).toEqual([false, true])
    const other = reach()
    other.it.note(A, CUT_SHORT)
    other.it.note(B, 'could not be reached')
    expect(other.it.mayBeCut()).toBe(false)
  })

  it('does not take one server alone, cut short, for the network', () => {
    const r = reach(false, [A])
    r.it.note(A, CUT_SHORT)
    expect(r.it.allCut()).toBe(false)
  })
})
