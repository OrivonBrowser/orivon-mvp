import { afterEach, describe, expect, it, vi } from 'vitest'
import { APPLIES_KEEP_MS, keptAnswer, noteSystemProxyWord, onSystemProxyWord, systemProxyForIntegrations, systemProxyWordOf } from '../integration-system-proxy.js'

vi.mock('../../auth/proxy-sign-in-state.js', () => ({ signInForNode: async () => ({ none: 'unanswered' }), onProxyAnswersChanged: () => {} }))

const NODE = 'integration:https://nodes.example#node'
afterEach(() => { noteSystemProxyWord(NODE, undefined, undefined); vi.restoreAllMocks() })

describe('the word of how an integration fares at the system\'s proxy', () => {
  it('is the last one said, is heard when it changes, and is said in the log', () => {
    let heard = 0
    const stop = onSystemProxyWord(() => { heard += 1 })
    const lines: string[] = []
    for (const word of ['through', 'sign-in', 'sign-in-kind'] as const) {
      noteSystemProxyWord(NODE, word, (line) => { lines.push(line) })
      expect(systemProxyWordOf(NODE)).toBe(word)
    }
    expect(lines).toEqual([
      `[route] the integration ${NODE} leaves through the system's proxy`,
      `[route] the integration ${NODE} is stopped by the system's proxy, which asks for a sign-in nobody has given`,
      `[route] the integration ${NODE} is stopped by the system's proxy, which asks for a sign-in of a kind Orivon cannot give for it`
    ])
    noteSystemProxyWord(NODE, undefined, (line) => { lines.push(line) })
    expect(systemProxyWordOf(NODE)).toBeUndefined()
    expect(lines).toHaveLength(3)
    expect(heard).toBe(4)
    stop()
  })

  it('is kept for the popup in a private session, whose log names no integration', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    systemProxyForIntegrations({ privateSession: true }).told?.(NODE, 'through')
    expect(systemProxyWordOf(NODE)).toBe('through')
    expect(info).not.toHaveBeenCalled()
    systemProxyForIntegrations({ privateSession: false }).told?.(NODE, 'sign-in')
    expect(info).toHaveBeenCalledOnce()
  })
})

describe('the answer to whether a proxy may apply', () => {
  it('is asked once for all who ask in a short while, again after that, and at once when the proxy moved', async () => {
    let now = 0
    let asked = 0
    let answer = false
    let moved: () => void = () => {}
    const applies = keptAnswer(async () => { asked += 1; return answer }, (listener) => { moved = listener }, () => now)
    expect(await Promise.all([applies(), applies()])).toEqual([false, false])
    expect(asked).toBe(1)
    answer = true
    now = APPLIES_KEEP_MS - 1
    expect(await applies()).toBe(false)
    moved()
    expect(await applies()).toBe(true)
    expect(asked).toBe(2)
    now += APPLIES_KEEP_MS
    await applies()
    expect(asked).toBe(3)
  })
})
