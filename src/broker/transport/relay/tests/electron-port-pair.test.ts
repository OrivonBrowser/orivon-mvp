import { describe, expect, it, vi } from 'vitest'

const calls: string[] = []
vi.mock('electron', () => ({
  MessageChannelMain: class {
    readonly port1 = { on: (event: string) => { calls.push(`on ${event}`) }, start: () => { calls.push('start') }, postMessage: () => {}, close: () => {} }
    readonly port2 = {}
  }
}))

const { realPortPair } = await import('../electron-port-pair.js')

describe('a port pair', () => {
  it('receives nothing until something listens, so what arrives early is held and not dropped', () => {
    const { port1 } = realPortPair()
    expect(calls).toEqual([])
    port1.onMessage(() => {})
    expect(calls).toEqual(['on message', 'start'])
  })
})
