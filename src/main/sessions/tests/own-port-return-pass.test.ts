// The one exception to the local-node port gate: a return pass lets the main frame of one tab navigate once to a port its principal listens on. Everything else stays cancelled.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loopbackPort } from '../../verifier/loopback-port.js'
import { grantReturnPass, seatIntegrationListenPorts, spendReturnPass } from '../own-port-question.js'

interface Run { (details: object, current: object): Promise<{ cancel?: boolean }> }
const registered = vi.hoisted(() => ({ runs: [] as unknown[] }))

vi.mock('electron', () => ({ app: { on: vi.fn() }, session: { defaultSession: {} } }))
vi.mock('../../../loader/electron/serve.js', () => ({ forEachAppSession: vi.fn() }))
vi.mock('../web-request-owner.js', () => ({
  webRequestOwnerFor: () => ({ onBeforeRequest: (_order: number, _filter: unknown, _matches: unknown, run: unknown) => { registered.runs.push(run); return { remove: vi.fn() } } })
}))

const PORT = 20_900
const OTHER_PORT = 20_901
const TAB = 7
const back = { url: `http://127.0.0.1:${String(PORT)}/callback?state=x`, resourceType: 'mainFrame', webContentsId: TAB }

let held: ReadonlySet<number>
let release: () => void

beforeEach(() => {
  held = new Set([PORT])
  release?.()
  release = grantReturnPass(TAB, () => held)
})

describe('a return pass', () => {
  it('lets through one navigation of its tab and no second', () => {
    expect(spendReturnPass(back)).toBe(true)
    expect(spendReturnPass(back)).toBe(false)
  })

  it.each([
    ['another tab', { ...back, webContentsId: TAB + 1 }],
    ['no tab', { ...back, webContentsId: undefined }],
    ['a frame', { ...back, resourceType: 'subFrame' }],
    ['a fetch', { ...back, resourceType: 'xhr' }],
    ['a socket', { ...back, url: `ws://127.0.0.1:${String(PORT)}/` }],
    ['a port the principal does not hold', { ...back, url: `http://127.0.0.1:${String(OTHER_PORT)}/` }]
  ])('lets nothing through for %s, and is not spent by it', (_what, request) => {
    expect(spendReturnPass(request)).toBe(false)
    expect(spendReturnPass(back)).toBe(true)
  })

  it('is refused once the principal no longer listens, and once taken back', () => {
    held = new Set()
    expect(spendReturnPass(back)).toBe(false)
    held = new Set([PORT])
    release()
    expect(spendReturnPass(back)).toBe(false)
  })

  it('never opens a port Orivon itself listens on', () => {
    const own = loopbackPort()
    held = new Set([own])
    expect(spendReturnPass({ ...back, url: `http://127.0.0.1:${String(own)}/` })).toBe(false)
  })

  it('is what the gate asks before it cancels the request', async () => {
    const { installLocalNodePortGate } = await import('../local-node-port-gate.js')
    seatIntegrationListenPorts(() => new Set([PORT]))
    installLocalNodePortGate({} as never)
    const run = registered.runs.at(-1) as Run
    expect(await run({ ...back, webContentsId: TAB + 1 }, {})).toEqual({ cancel: true })
    expect(await run({ ...back, resourceType: 'subFrame' }, {})).toEqual({ cancel: true })
    expect(await run(back, {})).toEqual({})
    expect(await run(back, {})).toEqual({ cancel: true })
  })
})
