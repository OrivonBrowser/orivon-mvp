import { describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'

// internal-session.ts imports `app`, `protocol` and `session` from 'electron' at module scope.
const fakeInternal = vi.hoisted(() => ({
  protocol: { handle: vi.fn() },
  webRequest: { onBeforeRequest: vi.fn() }
}))

vi.mock('electron', () => ({
  app: { isPackaged: true },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  session: { fromPartition: vi.fn(() => fakeInternal) }
}))

const { installInternalSession } = await import('../internal-session.js')
const { webRequestOwnerFor } = await import('../../sessions/web-request-owner.js')

describe('installInternalSession -- the session\'s listener is the module\'s own', () => {
  it('stays in place when the web-request owner is given a handler, or loses one, later: the owner never calls Electron for the event the module sets', () => {
    const internal = installInternalSession('/app/out/main')
    expect(internal).toBe(fakeInternal)
    expect(fakeInternal.webRequest.onBeforeRequest).toHaveBeenCalledTimes(1)

    const guard = webRequestOwnerFor(internal as unknown as Session).onBeforeRequest(0, { urls: ['https://*/*'] }, () => true, (_details, current) => current)
    guard.remove()

    expect(fakeInternal.webRequest.onBeforeRequest).toHaveBeenCalledTimes(1)
  })
})
