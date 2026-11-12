// The internal-pages session sets its own request listener, so the hold on a new session (route/session-hold.ts) reaches it
// there: the one request it lets through, the dev server's socket, waits for the session's first proxy setting.

import { describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'

const fakeInternal = vi.hoisted(() => {
  process.env['ELECTRON_RENDERER_URL'] = 'http://localhost:5173'
  return { protocol: { handle: vi.fn() }, webRequest: { onBeforeRequest: vi.fn() } }
})

vi.mock('electron', () => ({
  app: { isPackaged: false },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  session: { fromPartition: vi.fn(() => fakeInternal) }
}))

const { installInternalSession } = await import('../internal-session.js')
const { holdNewSession } = await import('../../route/session-hold.js')
const { trackProxySet } = await import('../../route/proxy-answers.js')

type Listener = (details: { url: string }, callback: (response: { cancel?: boolean }) => void) => void

const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

describe('the internal-pages session\'s own request listener', () => {
  it('refuses what is not the dev server\'s socket at once, whatever the hold, and holds the socket until the session has a proxy setting', async () => {
    const internal = installInternalSession('/app/out/main')
    holdNewSession(internal as Session)
    const listener = fakeInternal.webRequest.onBeforeRequest.mock.calls.at(-1)?.at(-1) as Listener

    const elsewhere = vi.fn()
    listener({ url: 'https://example.com/' }, elsewhere)
    expect(elsewhere, 'nothing waits for a request that is refused anyway').toHaveBeenCalledWith({ cancel: true })

    const socket = vi.fn()
    listener({ url: 'ws://localhost:5173/' }, socket)
    await flush()
    expect(socket, 'waits').not.toHaveBeenCalled()
    await trackProxySet(internal, async () => {}, undefined, { mode: 'system' })
    await flush()
    expect(socket).toHaveBeenCalledWith({})
  })
})
