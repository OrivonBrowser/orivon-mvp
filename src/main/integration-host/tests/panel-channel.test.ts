import { describe, expect, it, vi } from 'vitest'
import { INTEGRATION_PANEL_CHANNEL } from '../../channels.js'
import { MAX_REASON, answerPanel } from '../panel-channel.js'
import type { PanelContext } from '../../shell/confirm-sheet/panel-seam.js'

const URL = 'https://ledger.example/panel.html'
const CONTEXT: PanelContext = { code: 'ETH_0_1', facts: { headline: 'Send 0.5 ETH', rows: [{ label: 'To', value: '0x12' }], chips: [] }, operationId: 'op-1' }

function setup (door?: (method: string, payload: unknown) => Promise<unknown>) {
  const frame = { url: URL }
  const state = { frame: frame as { url: string } | null }
  let handler: ((event: { senderFrame: unknown }, message: unknown) => unknown) | undefined
  const hooks = { reject: vi.fn(), height: vi.fn() }
  const channels: string[] = []
  answerPanel({ ipc: { handle: (channel, listener) => { channels.push(channel); handler = listener } }, mainFrame: () => state.frame }, URL, CONTEXT, hooks, door)
  const ask = (message: unknown, from: unknown = frame): unknown => handler?.({ senderFrame: from }, message)
  return { ask, hooks, state, frame, channels }
}

describe('what a panel may ask of the browser', () => {
  it('speaks on the one channel', () => {
    expect(setup().channels).toEqual([INTEGRATION_PANEL_CHANNEL])
  })

  it('is told the operation: the code, the facts and the operation id, as a copy', () => {
    const { ask } = setup()
    const told = ask({ type: 'context' }) as PanelContext
    expect(told).toEqual(CONTEXT)
    expect(told).not.toBe(CONTEXT)
    expect(Object.keys(told).sort()).toEqual(['code', 'facts', 'operationId'])
  })

  it('may reject, with a reason cut to a line the browser can keep', () => {
    const { ask, hooks } = setup()
    expect(ask({ type: 'reject', reason: 'No.' })).toEqual({ ok: true })
    expect(hooks.reject).toHaveBeenLastCalledWith('No.')
    ask({ type: 'reject', reason: 'x'.repeat(MAX_REASON + 50) })
    expect(hooks.reject).toHaveBeenLastCalledWith('x'.repeat(MAX_REASON))
    ask({ type: 'reject', reason: { toString: 'no' } })
    expect(hooks.reject).toHaveBeenLastCalledWith('')
  })

  it('hands a height on only when it is a whole number a page could be', () => {
    const { ask, hooks } = setup()
    expect(ask({ type: 'height', px: 300 })).toEqual({ ok: true })
    expect(hooks.height).toHaveBeenCalledWith(300)
    for (const px of [-1, 1.5, Number.NaN, Infinity, 20_001, '300', null, undefined]) expect(ask({ type: 'height', px })).toEqual({ ok: false })
    expect(hooks.height).toHaveBeenCalledTimes(1)
    // The browser's preload says `measured`; anything but the plain `true` is a page's own ask.
    expect(ask({ type: 'height', px: 90, measured: true })).toEqual({ ok: true })
    expect(hooks.height).toHaveBeenLastCalledWith(90, true)
    expect(ask({ type: 'height', px: 91, measured: 'true' })).toEqual({ ok: true })
    expect(hooks.height).toHaveBeenLastCalledWith(91)
    expect(ask({ type: 'height', px: 20_001, measured: true })).toEqual({ ok: false })
    expect(hooks.height).toHaveBeenCalledTimes(3)
  })

  it('has no way to confirm: any other message is answered with nothing and changes nothing', () => {
    const { ask, hooks } = setup()
    for (const message of [{ type: 'confirm' }, { type: 'press', button: 'confirm' }, { type: 'answer', answer: 'confirm' }, {}, null, 'confirm', 7, []]) expect(ask(message)).toBeUndefined()
    expect(hooks.reject).not.toHaveBeenCalled()
    expect(hooks.height).not.toHaveBeenCalled()
  })

  it('answers the main frame at the address it was opened at and nothing else', () => {
    const { ask, hooks, state } = setup()
    expect(ask({ type: 'reject', reason: 'x' }, { url: URL })).toBeUndefined()
    expect(ask({ type: 'context' }, null)).toBeUndefined()
    state.frame = { url: 'https://ledger.example/other.html' }
    expect(ask({ type: 'context' }, state.frame)).toBeUndefined()
    state.frame = null
    expect(ask({ type: 'reject', reason: 'x' })).toBeUndefined()
    expect(hooks.reject).not.toHaveBeenCalled()
  })
})

describe('what a panel may ask of the Account\'s secrets', () => {
  it('is answered by the door of the Account, with the result or the failure as an envelope, from the panel\'s main frame at its address only', async () => {
    const seen: Array<[string, unknown]> = []
    const door = vi.fn(async (method: string, payload: unknown) => {
      seen.push([method, payload])
      if (method === 'secrets.decrypt') throw Object.assign(new Error('not a secret of this origin'), { code: 'invalid' })
      return Uint8Array.from([1])
    })
    const { ask, state, frame } = setup(door)
    expect(await ask({ type: 'secrets', method: 'secrets.encrypt', payload: { plaintext: new Uint8Array([7]) } })).toEqual({ id: 'secrets', ok: true, result: Uint8Array.from([1]) })
    expect(await ask({ type: 'secrets', method: 'secrets.decrypt', payload: { ciphertext: new Uint8Array([7]) } })).toMatchObject({ id: 'secrets', ok: false, code: 'invalid' })
    expect(seen.map(([method]) => method)).toEqual(['secrets.encrypt', 'secrets.decrypt'])
    expect(ask({ type: 'secrets', method: 'secrets.available' }, { url: URL })).toBeUndefined()
    state.frame = { url: 'https://elsewhere.example/' }
    expect(ask({ type: 'secrets', method: 'secrets.available' }, state.frame)).toBeUndefined()
    state.frame = null
    expect(ask({ type: 'secrets', method: 'secrets.available' }, frame)).toBeUndefined()
    expect(door).toHaveBeenCalledTimes(2)
  })

  it('carries a method that is not text to the door as the empty one, which it refuses', async () => {
    const door = vi.fn(async () => await Promise.resolve(true))
    const { ask } = setup(door)
    await ask({ type: 'secrets', method: { toString: 'x' } })
    expect(door).toHaveBeenCalledWith('', undefined)
  })

  it('answers nothing for a panel that was given no door', () => {
    const { ask } = setup()
    expect(ask({ type: 'secrets', method: 'secrets.available' })).toBeUndefined()
  })
})
