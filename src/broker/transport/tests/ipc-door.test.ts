// door.request and door.wait over the control channel: the shape checked before anything runs, the handler reached only through main's context, the origin taken from the frame.

import { describe, expect, it } from 'vitest'
import { NO_BUDGET } from '../../../main/channels.js'
import { handleControlRequest } from '../ipc.js'
import type { ControlCtx, DoorHost } from '../control-ctx.js'
import { APP, OTHER, envelope, fakePortPair, fakeTransport, frameFor, NO_FRAME, stubBroker } from './ipc.test-helpers.js'

const broker = stubBroker([], {})
const transport = fakeTransport(fakePortPair().pair)
const call = (payload: unknown, timeoutMs = NO_BUDGET) => envelope('door.request', payload, timeoutMs)
const wait = (payload: unknown) => envelope('door.wait', payload, 5_000)
const good = { door: 'fixture', method: 'sign', args: [] }

function world () {
  const seen: unknown[] = []
  const doors: DoorHost = {
    request: async (origin, request) => { seen.push({ origin, request }); return { ok: true, result: 'r' } },
    wait: async (origin, asked) => { seen.push({ origin, door: asked.door }); return null }
  }
  const ctx: ControlCtx = { requestGrant: undefined, compat: { doors } }
  const send = async (message: ReturnType<typeof envelope>, frame = frameFor(APP), context: ControlCtx | undefined = ctx, attributed?: () => boolean) =>
    await handleControlRequest(broker, frame, message, transport, undefined, context, undefined, attributed)
  return { send, seen }
}

describe('door messages', () => {
  it('refuses a payload that is not one call or wait, before any handler runs', async () => {
    const w = world()
    const bad: unknown[] = [undefined, null, 'sign', [], {}, { door: 'fixture' }, { ...good, door: '' }, { ...good, door: 'x'.repeat(130) }, { ...good, method: 7 }, { ...good, args: {} }, { ...good, args: new Array(9).fill(1) }, { ...good, args: ['x'.repeat(400_000)] }, { ...good, origin: 'https://evil.example' }]
    for (const payload of bad) expect(await w.send(call(payload)), JSON.stringify(payload)?.slice(0, 60)).toMatchObject({ ok: false, code: 'invalid' })
    for (const payload of [undefined, {}, { door: 7 }, { door: 'fixture', frame: 1 }]) expect(await w.send(wait(payload))).toMatchObject({ ok: false, code: 'invalid' })
    expect(w.seen).toEqual([])
  })

  it('answers unavailable when main has installed no door host', async () => {
    const w = world()
    const none: ControlCtx = { requestGrant: undefined }
    expect(await w.send(call(good), frameFor(APP), none)).toMatchObject({ ok: false, code: 'unavailable' })
    expect(await w.send(wait({ door: 'fixture' }), frameFor(APP), none)).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('refuses a frame with no authenticated origin, and a document not attributed to its origin', async () => {
    const w = world()
    expect(await w.send(call(good), NO_FRAME)).toMatchObject({ ok: false, code: 'denied' })
    expect(await w.send(call(good), frameFor(APP), undefined, () => false)).toMatchObject({ ok: false, code: 'denied' })
    expect(w.seen).toEqual([])
  })

  it('is not reachable as an extension\'s own page: only the use.* calls take that principal', async () => {
    const w = world()
    const response = await handleControlRequest(broker, NO_FRAME, call(good), transport, undefined, { requestGrant: undefined, compat: { doors: { request: async () => { throw new Error('reached') }, wait: async () => null } } }, undefined, undefined, undefined, () => true)
    expect(response).toMatchObject({ ok: false, code: 'denied' })
    expect(w.seen).toEqual([])
  })

  it('hands the handler the origin of the sending frame, and takes a call with no budget', async () => {
    const w = world()
    expect(await w.send(call(good), frameFor(OTHER))).toMatchObject({ ok: true, result: { ok: true, result: 'r' } })
    expect(await w.send(wait({ door: 'fixture' }), frameFor(OTHER))).toMatchObject({ ok: true, result: null })
    expect(w.seen).toEqual([{ origin: OTHER, request: good }, { origin: OTHER, door: 'fixture' }])
  })
})
