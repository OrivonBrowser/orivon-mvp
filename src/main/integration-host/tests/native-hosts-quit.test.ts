// The programs of every live host are ended at the browser's quit within the quit's own short wait, and a host that ends by itself keeps the ordinary one.
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { ORIGIN } from '../../integrations/tests/support.js'
import { KILL_GRACE_MS, QUIT_GRACE_MS } from '../../native/limits.js'
import { createNativeHosts } from '../native-bridge.js'
import type { NativeContents } from '../native-bridge.js'

const closed = vi.hoisted(() => [] as Array<number | undefined>)
vi.mock('../../native/native-door.js', () => ({ createNativeDoor: () => ({ closeAll: async (graceMs?: number) => { closed.push(graceMs) }, recheck: async () => {} }) }))

const contents = (): EventEmitter & NativeContents => Object.assign(new EventEmitter(), { ipc: { handle: () => {} }, mainFrame: null, isDestroyed: () => false }) as unknown as EventEmitter & NativeContents

describe('the programs of the live hosts', () => {
  it('are all ended at the quit, in less time than a host that ends by itself gives its own', async () => {
    const hosts = createNativeHosts({ integrations: { entries: () => [] }, broker: () => undefined, limiter: undefined, privateSession: false, home: '/nonexistent', webFolders: () => [], workRoot: '/nonexistent', log: () => {} })
    const views = [contents(), contents(), contents()]
    for (const [at, view] of views.entries()) hosts.attach({ principal: integrationPrincipal(ORIGIN, `n${String(at)}`)!, kind: 'installed' }, view)
    views[0]!.emit('destroyed')
    expect(closed).toEqual([undefined])
    await vi.waitFor(() => { expect(closed).toHaveLength(1) })
    await new Promise((resolve) => { setImmediate(resolve) })
    await hosts.endAtQuit()
    expect(closed).toEqual([undefined, QUIT_GRACE_MS, QUIT_GRACE_MS])
    expect(QUIT_GRACE_MS).toBeLessThan(KILL_GRACE_MS)
  })
})
