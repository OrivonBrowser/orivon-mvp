import { beforeEach, describe, expect, it, vi } from 'vitest'

interface Registered {
  readonly filter: { urls: string[], types: string[] }
  readonly run: (details: { url: string, resourceType: string, frame?: { url: string, parent: null } }, current: object) => Promise<object>
}
const registered = vi.hoisted(() => ({ runs: [] as Registered[] }))

vi.mock('electron', () => ({ webContents: { fromId: vi.fn() } }))
vi.mock('../../../loader/electron/serve.js', () => ({ forEachAppSession: vi.fn(), holdsListenGrant: vi.fn(async () => true) }))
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

describe('a request to a loopback port that the page of an app that listens does not hold', () => {
  const verdictOf = async (resourceType: string): Promise<object> => {
    const { installOwnListenerMediaGate } = await import('../own-listener-media-gate.js')
    installOwnListenerMediaGate({} as never, () => ({ embed: { holdsListenerSync: () => false } }) as never)
    const { run } = registered.runs[0]!
    return await run({ url: 'http://127.0.0.1:9999/', resourceType, frame: { url: 'http://127.0.0.1:8000/', parent: null } }, { marker: 3 })
  }

  it.each(['image', 'media', 'subFrame', 'xhr', 'other'])('is cancelled as %s', async (resourceType) => {
    expect(await verdictOf(resourceType)).toEqual({ marker: 3, cancel: true })
  })

  it('is passed on when it is where the tab goes', async () => {
    expect(await verdictOf('mainFrame')).toEqual({ marker: 3 })
  })
})
