import { describe, expect, it, vi } from 'vitest'
import { REQUEST_VALUE, answerOfReport, requestOf, viewOfReport } from '../own-node-wire.js'
import { startOwnNodeRelay } from '../own-node-relay.js'
import type { OwnNodeKeeper } from '../own-node.js'

const VIEW = { chosen: 'builtin', named: false, url: undefined, shown: undefined, road: undefined, tokenKept: false, tokenLasts: false, checking: false, words: 'No node of yours is named.' } as const

function keeper (): OwnNodeKeeper {
  const reply = async (words: string): Promise<{ ok: boolean, words: string, view: typeof VIEW }> => ({ ok: true, words, view: VIEW })
  return {
    view: async () => VIEW,
    check: vi.fn(async () => await reply('checked')),
    choose: vi.fn(async () => await reply('chosen')),
    forget: vi.fn(async () => await reply('forgotten')),
    chosen: () => 'builtin',
    handle: () => undefined
  } as unknown as OwnNodeKeeper
}

describe('the page\'s side of the requests about its node', () => {
  it('reports what it holds at its start, hands a lent request to the keeper once, and reports the answer to it', async () => {
    const held = keeper()
    const reports: Array<Record<string, string | boolean>> = []
    let lent: string | undefined = JSON.stringify({ id: 'r1', type: 'check', url: 'http://127.0.0.1:1633', token: 'tok-abc' })
    const stop = startOwnNodeRelay({ keeper: held, values: async () => lent === undefined ? {} : { [REQUEST_VALUE]: lent }, report: async (report) => { reports.push(report) }, everyMs: 5 })
    await vi.waitFor(() => { expect(reports.some((report) => report['own.answer.id'] === 'r1')).toBe(true) })
    await new Promise((resolve) => setTimeout(resolve, 40))
    stop()
    lent = undefined
    expect(held.check).toHaveBeenCalledTimes(1)
    expect(held.check).toHaveBeenCalledWith({ url: 'http://127.0.0.1:1633', token: 'tok-abc' })
    const [first] = reports
    expect(viewOfReport(first ?? {})).toMatchObject({ chosen: 'builtin', named: false })
    const answered = reports.find((report) => report['own.answer.id'] === 'r1')
    expect(answerOfReport(answered ?? {})).toEqual({ id: 'r1', ok: true, words: 'checked' })
    expect(JSON.stringify(reports)).not.toContain('tok-abc')
  })

  it('reads only a request of a known shape', () => {
    expect(requestOf(JSON.stringify({ id: 'a', type: 'choose', node: 'own' }))).toEqual({ id: 'a', type: 'choose', node: 'own' })
    expect(requestOf(JSON.stringify({ id: 'a', type: 'choose', node: 'elsewhere' }))).toBeUndefined()
    expect(requestOf(JSON.stringify({ id: '', type: 'forget' }))).toBeUndefined()
    expect(requestOf('not json')).toBeUndefined()
    expect(requestOf(undefined)).toBeUndefined()
  })
})
