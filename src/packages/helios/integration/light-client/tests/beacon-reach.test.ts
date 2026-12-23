import { describe, expect, it } from 'vitest'
import { firstBeaconReach } from '../beacon-reach.js'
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
})
