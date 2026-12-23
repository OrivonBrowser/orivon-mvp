import { describe, expect, it, vi } from 'vitest'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import type { Grant } from '../../../contracts/index.js'

// The words of the row are the renderer's (`../../consent/grant-prompt-render.ts`); here a fixed summary stands in, so the
// test is about which row shows, and that no score level softens it.
vi.mock('../../consent/grant-prompt-render.js', () => ({
  describeCapabilityGrant: () => ({ warning: true, message: '⚠ Run a program on your computer with everything you can do on it', keepsWarning: true })
}))
const { withBareWorkerRow } = await import('../bare-worker-row.js')
const { BARE_WORKER_LISTED_NOTE, BARE_WORKER_LOST_NOTE, BARE_WORKER_OFF_NOTE, BARE_WORKER_PRIVATE_NOTE } = await import('../../consent/bare-worker-words.js')

const ORIGIN = 'https://k51listed.ipns.orivon'
const declares = manifestWith({ bare: { worker: { pack: 'worker/', entries: ['main.js'] } } } as never)
const OTHER = { capability: 'fs', on: true, canTurnOn: true, warning: false, message: 'Store files', patterns: [] } as const
const session = { id: 'g', origin: 'http://127.0.0.1:5173', capability: 'bare.worker', patterns: [], grantedAt: 0 } as unknown as Grant
const switches = (on: boolean | undefined) => ({ listedState: () => on === undefined ? undefined : on ? { on } : { on, off: 'person' as const }, turnOff: () => false, turnOn: () => false })

describe('withBareWorkerRow', () => {
  it('shows a listed publisher\'s row granted, with the note that says where the grant comes from, after the other rows', () => {
    const rows = withBareWorkerRow([OTHER], ORIGIN, declares, [], switches(true))
    expect(rows.map((row) => row.capability)).toEqual(['fs', 'bare.worker'])
    expect(rows[1]).toEqual({ capability: 'bare.worker', on: true, canTurnOn: true, warning: true, message: '⚠ Run a program on your computer with everything you can do on it', patterns: [], note: BARE_WORKER_LISTED_NOTE })
    expect(BARE_WORKER_LISTED_NOTE).toBe("Granted by Orivon's list of known developers.")
  })

  it('shows it off, and able to be turned on again, once the person turned it off', () => {
    const [row] = withBareWorkerRow([], ORIGIN, declares, [], switches(false))
    expect(row).toMatchObject({ capability: 'bare.worker', on: false, canTurnOn: true, note: BARE_WORKER_OFF_NOTE })
  })

  it.each([['lost', BARE_WORKER_LOST_NOTE], ['private', BARE_WORKER_PRIVATE_NOTE]] as const)('says why it is off, and never that the person turned it off, when it is off for %s', (off, note) => {
    const [row] = withBareWorkerRow([], ORIGIN, declares, [], { ...switches(false), listedState: () => ({ on: false, off }) })
    expect(row).toMatchObject({ on: false, canTurnOn: true, note })
  })

  it('shows a loopback page\'s session grant as held, with no note', () => {
    const [row] = withBareWorkerRow([], 'http://127.0.0.1:5173', declares, [session], switches(undefined))
    expect(row).toEqual({ capability: 'bare.worker', on: true, canTurnOn: true, warning: true, message: '⚠ Run a program on your computer with everything you can do on it', patterns: [] })
  })

  it('shows nothing for an origin that is neither listed nor holding a session grant, and drops a row an ordinary builder offered', () => {
    expect(withBareWorkerRow([OTHER], 'https://example.com', declares, [], switches(undefined))).toEqual([OTHER])
    const offered = { ...OTHER, capability: 'bare.worker' } as const
    expect(withBareWorkerRow([OTHER, offered], 'https://example.com', declares, [], switches(undefined))).toEqual([OTHER])
    expect(withBareWorkerRow([OTHER], 'https://example.com', declares, [], undefined)).toEqual([OTHER])
  })

  it('shows nothing when the manifest declares no worker, listed or not', () => {
    const rows = [OTHER]
    expect(withBareWorkerRow(rows, ORIGIN, manifestWith({}), [session], switches(true))).toBe(rows)
  })

  it('keeps its warning at Web3 Score Level 4, listed or loopback', () => {
    expect(withBareWorkerRow([], ORIGIN, declares, [], switches(true), 4)[0]).toMatchObject({ warning: true, message: expect.stringContaining('⚠') })
    expect(withBareWorkerRow([], 'http://127.0.0.1:5173', declares, [session], switches(undefined), 4)[0]).toMatchObject({ warning: true, message: expect.stringContaining('⚠') })
  })
})
