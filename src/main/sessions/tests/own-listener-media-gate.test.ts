import { beforeEach, describe, expect, it, vi } from 'vitest'

interface Registered {
  readonly filter: { urls: string[], types: string[] }
  readonly run: (details: { url: string, resourceType: string }, current: object) => Promise<object>
}
const registered = vi.hoisted(() => ({ runs: [] as Registered[] }))

vi.mock('electron', () => ({ webContents: { fromId: vi.fn() } }))
vi.mock('../../../loader/electron/serve.js', () => ({ forEachAppSession: vi.fn(), holdsListenGrant: vi.fn(async () => false) }))
vi.mock('../website-sessions.js', () => ({ forEachWebsiteSession: vi.fn() }))
vi.mock('../web-request-owner.js', () => ({
  webRequestOwnerFor: () => ({
    onBeforeRequest: (_order: number, filter: Registered['filter'], _matches: unknown, run: Registered['run']) => { registered.runs.push({ filter, run }); return { remove: vi.fn() } }
  })
}))

beforeEach(() => { registered.runs.length = 0 })

describe('a loopback image or media request the gate cannot judge', () => {
  it('is cancelled and said, where the broker cannot be asked, never passed as "no opinion"', async () => {
    const { installOwnListenerMediaGate } = await import('../own-listener-media-gate.js')
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    installOwnListenerMediaGate({} as never, () => { throw new Error('no broker') })
    const { run } = registered.runs[0]!
    expect(await run({ url: 'http://127.0.0.1:9999/a.png', resourceType: 'image' }, { marker: 1 })).toEqual({ marker: 1, cancel: true })
    expect(said).toHaveBeenCalledTimes(1)
    said.mockRestore()
  })

  it('is judged as before when nothing fails: a request that is not to a loopback port is passed on', async () => {
    const { installOwnListenerMediaGate } = await import('../own-listener-media-gate.js')
    installOwnListenerMediaGate({} as never, () => undefined)
    const { run } = registered.runs[0]!
    const answer = await run({ url: 'https://example.com/a.png', resourceType: 'image' }, { marker: 2 })
    expect(answer).toEqual({ marker: 2 })
  })
})
