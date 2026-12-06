import { describe, expect, it, vi } from 'vitest'
import { PinningPart } from '../pinning-part.js'
import { ipfsGui } from '../index.js'
import { nodeSettings } from '../node-settings-section.js'
import { pinning } from '../pinning-section.js'
import type { OrivonInternal } from '../../../../renderer/pages/shared/bridge.js'

const NOT_SET = { set: false, persistent: true }
const SET = { set: true, host: 'pins.example', persistent: true }

function part (replies: unknown[]): { part: PinningPart, request: ReturnType<typeof vi.fn>, redraws: () => number } {
  let redraws = 0
  const request = vi.fn(async () => {
    const reply = replies.shift()
    if (reply instanceof Error) throw reply
    return reply
  })
  return { part: new PinningPart({ request } as unknown as OrivonInternal, () => { redraws += 1 }), request, redraws: () => redraws }
}

describe('the pinning service part of the IPFS package page', () => {
  it('is the package\'s module under its own name, with the parts registered beside the node\'s settings and the two rows', () => {
    expect(ipfsGui.name).toBe('orivon.ipfs')
    expect(ipfsGui.parts.map((def) => def.name)).toEqual(['nodeSettings', 'pinning'])
    expect(ipfsGui.sections).toEqual([nodeSettings, pinning])
    expect(pinning.rows.map((row) => row.id)).toEqual(['pinning-service', 'pinning-examples'])
  })

  it('asks main for its view and keeps it', async () => {
    const { part: p, request } = part([NOT_SET])
    expect(p.view).toBeNull()
    await p.load()
    expect(p.view).toEqual(NOT_SET)
    expect(request).toHaveBeenCalledWith('pinning', { type: 'view' })
  })

  it('sends the address, the gateway and the token it was given, shows it is working, and takes the view main answers with', async () => {
    const { part: p, request, redraws } = part([{ ok: true, view: SET }])
    const sent = p.connect('https://pins.example/psa', '', 'tk-0123456789')
    expect(p.busy).toBe(true)
    await sent
    expect(request).toHaveBeenCalledWith('pinning', { type: 'connect', url: 'https://pins.example/psa', gateway: '', token: 'tk-0123456789' })
    expect(p.view).toEqual(SET)
    expect(p.busy).toBe(false)
    expect(p.problem).toBeUndefined()
    expect(redraws()).toBe(2)
  })

  it('keeps what main refused it with, in words and with the field it is about, and holds no view it was not given', async () => {
    const { part: p } = part([{ ok: false, field: 'token', reason: 'the service did not accept the token' }])
    await p.connect('https://pins.example/psa', 'https://gw.example', 'tk-0123456789')
    expect(p.problem).toEqual({ field: 'token', reason: 'the service did not accept the token' })
    expect(p.draft).toEqual({ url: 'https://pins.example/psa', gateway: 'https://gw.example' })
    expect(JSON.stringify(p)).not.toContain('tk-0123456789')
    expect(p.view).toBeNull()
    expect(p.busy).toBe(false)
  })

  it('says the browser did not answer when it does not, and forgets a connection on request', async () => {
    const { part: p } = part([new Error('closed'), { ok: true, view: NOT_SET }])
    await p.connect('https://pins.example/psa', '', 'tk-0123456789')
    expect(p.problem).toEqual({ field: 'service', reason: 'the browser did not answer' })
    await p.forget()
    expect(p.problem).toBeUndefined()
    expect(p.view).toEqual(NOT_SET)
  })

  it('takes the view main publishes when it changes, and no other event', () => {
    const { part: p, redraws } = part([])
    expect(p.handle('settings.changed', SET)).toBe(false)
    expect(p.handle('pinning.changed', SET)).toBe(true)
    expect(p.view).toEqual(SET)
    expect(redraws()).toBe(1)
    expect(p.handle('pinning.changed', { set: 5 })).toBe(true)
    expect(p.view).toEqual(SET)
  })
})

describe('the pinning service section', () => {
  it('says what the service holds, that it is the person\'s to choose and pay, and that the token goes only to the service', () => {
    const words = `${pinning.intro ?? ''} ${pinning.rows.map((row) => row.help ?? '').join(' ')}`
    expect(words).toMatch(/you pay it/)
    expect(words).toMatch(/copy of everything in that folder/)
    expect(words).toMatch(/token, which goes only to the service's own address/)
    expect(words).toMatch(/This computer must stay on/)
  })
})
