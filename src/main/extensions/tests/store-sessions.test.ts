import { describe, expect, it, vi } from 'vitest'

const defaultSession = {}
const earlier = {}
let onCreated: ((created: object) => void) | undefined

vi.mock('electron', () => ({
  app: { on: (_event: string, listener: (created: object) => void) => { onCreated = listener } },
  session: { defaultSession }
}))
vi.mock('../../sessions/website-sessions.js', () => ({
  forEachWebsiteSession: (install: (target: object) => void) => { install(defaultSession); install(earlier) }
}))

const { fitStoreInEverySession } = await import('../store-sessions.js')

describe('fitStoreInEverySession', () => {
  it('fits every session but the default one, earlier and later, once each', () => {
    const fit = vi.fn(async (_target: unknown) => {})
    fitStoreInEverySession(fit)
    const later = {}
    onCreated?.(later)
    onCreated?.(later)
    onCreated?.(earlier)
    onCreated?.(defaultSession)
    expect(fit.mock.calls.map(([target]) => target)).toEqual([earlier, later])
  })
})
