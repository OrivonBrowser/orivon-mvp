import { describe, expect, it, vi } from 'vitest'
import { INTEGRATION_PANEL_CHANNEL } from '../../channels.js'
import { MAX_REASON, answerPanel } from '../panel-channel.js'
import type { PanelContext } from '../../shell/confirm-sheet/panel-seam.js'

const URL = 'https://ledger.example/panel.html'
const CONTEXT: PanelContext = { code: 'ETH_0_1', facts: { headline: 'Send 0.5 ETH', rows: [{ label: 'To', value: '0x12' }], chips: [] }, operationId: 'op-1' }

function setup () {
  const frame = { url: URL }
  const state = { frame: frame as { url: string } | null }
  let handler: ((event: { senderFrame: unknown }, message: unknown) => unknown) | undefined
  const hooks = { reject: vi.fn(), height: vi.fn() }
  const channels: string[] = []
  answerPanel({ ipc: { handle: (channel, listener) => { channels.push(channel); handler = listener } }, mainFrame: () => state.frame }, URL, CONTEXT, hooks)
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
