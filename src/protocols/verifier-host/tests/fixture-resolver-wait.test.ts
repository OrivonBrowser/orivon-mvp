import { describe, expect, it } from 'vitest'
import { createFixtureResolver } from '../fixture-resolver.js'
import type { FromHost } from '../protocol.js'

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'

function posts (): { sent: FromHost[], post: (message: FromHost) => void } {
  const sent: FromHost[] = []
  return { sent, post: (message) => { sent.push(message) } }
}

const states = (sent: readonly FromHost[]): string[] => sent.map((m) => (m.type === 'code-wait' ? `${m.state} ${m.code} ${m.onBehalfOf}` : m.type))

describe('a fixture name that carries delayMs', () => {
  it('waits that long with the wait on the names code reported meanwhile, and answers after', async () => {
    const { sent, post } = posts()
    const resolver = createFixtureResolver({ 'slow.eth': { contenthash: `ipfs://${CID}`, delayMs: '40' } }, '.eth', post)
    const pending = resolver.resolve('slow.eth')
    expect(states(sent)).toEqual(['start NAMES_0_1 load of slow.eth'])
    const started = Date.now()
    const records = await pending
    expect(Date.now() - started).toBeGreaterThanOrEqual(30)
    expect(records.map((r) => r.type)).toEqual(['contenthash'])
    expect(states(sent)).toEqual(['start NAMES_0_1 load of slow.eth', 'end NAMES_0_1 load of slow.eth'])
  })

  it('ends the wait when the load is cancelled', async () => {
    const { sent, post } = posts()
    const resolver = createFixtureResolver({ 'slow.eth': { contenthash: `ipfs://${CID}`, delayMs: '30000' } }, '.eth', post)
    const cancel = new AbortController()
    const pending = resolver.resolve('slow.eth', cancel.signal)
    cancel.abort(new Error('closed'))
    await expect(pending).rejects.toThrow('closed')
    expect(states(sent).at(-1)).toBe('end NAMES_0_1 load of slow.eth')
  })

  it('reports nothing for a fixture name without a delay', async () => {
    const { sent, post } = posts()
    await createFixtureResolver({ 'fast.eth': `ipfs://${CID}` }, '.eth', post).resolve('fast.eth')
    expect(sent).toEqual([])
  })

  it.each(['-1', '1.5', 'soon', '30001', '123456', ''])('refuses a delayMs of %j', (delayMs) => {
    expect(() => createFixtureResolver({ 'slow.eth': { contenthash: `ipfs://${CID}`, delayMs } })).toThrow(/delayMs/)
  })
})
