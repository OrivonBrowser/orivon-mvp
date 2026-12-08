// integrations.install's control-channel wiring: what is checked before main is asked, and that nothing a page says reaches main but the
// request itself, beside the origin the transport derived. The sheet and the install are src/main/page-install/'s job.

import { describe, expect, it, vi } from 'vitest'
import type { InstallRequest } from '../../../contracts/index.js'
import type { InstallBegin, InstallHost } from '../install-host.js'
import { handleControlRequest } from '../ipc.js'
import { APP, envelope, frameFor, stubBroker } from './ipc.test-helpers.js'

const REQUEST: InstallRequest = { address: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', sha256: `sha256:${'ab'.repeat(32)}`, package: 'com.example.pkg' }
const NOTHING = { heldSync: () => false }

const hostAnswering = (outcome: 'installed' | 'updated' | 'cancelled' | 'refused'): { host: InstallHost, begin: ReturnType<typeof vi.fn<(call: InstallBegin) => Promise<typeof outcome>>> } => {
  const begin = vi.fn<(call: InstallBegin) => Promise<typeof outcome>>(async () => outcome)
  return { host: { begin }, begin }
}

describe('integrations.install', () => {
  it('asks the host with the origin the transport derived, the request and the sending tab, and answers what it says', async () => {
    const { host, begin } = hostAnswering('installed')
    const event = frameFor(APP)
    const response = await handleControlRequest(stubBroker([], NOTHING), event, envelope('integrations.install', { request: REQUEST }), undefined, undefined, { requestGrant: undefined, installHost: host })
    expect(response).toEqual({ id: 'req-1', ok: true, result: 'installed' })
    expect(begin).toHaveBeenCalledTimes(1)
    expect(begin.mock.calls[0]?.[0]).toMatchObject({ origin: APP, request: REQUEST, sender: event.sender })
    expect(begin.mock.calls[0]?.[0].stillOn()).toBe(true)
  })

  it('needs no grant: the person\'s answer in the sheet is the consent', async () => {
    const { host } = hostAnswering('cancelled')
    const response = await handleControlRequest(stubBroker([], NOTHING), frameFor(APP), envelope('integrations.install', { request: REQUEST }), undefined, undefined, { requestGrant: undefined, installHost: host })
    expect(response).toEqual({ id: 'req-1', ok: true, result: 'cancelled' })
  })

  it('is refused, with the host never asked, from a page that is not on a secure origin', async () => {
    const { host, begin } = hostAnswering('installed')
    const response = await handleControlRequest(stubBroker([], NOTHING), frameFor('http://app.example'), envelope('integrations.install', { request: REQUEST }), undefined, undefined, { requestGrant: undefined, installHost: host })
    expect(response).toEqual({ id: 'req-1', ok: true, result: 'refused' })
    expect(begin).not.toHaveBeenCalled()
  })

  it('is invalid, with the host never asked, for anything but the request: a missing field, a field of another type, an extra key', async () => {
    const { host, begin } = hostAnswering('installed')
    const ctx = { requestGrant: undefined, installHost: host }
    for (const payload of [undefined, null, 'x', {}, { request: null }, { request: {} }, { request: { address: REQUEST.address } }, { request: { ...REQUEST, sha256: 5 } }, { request: { ...REQUEST, package: 5 } }, { request: { ...REQUEST, extra: 1 } }, { request: REQUEST, extra: 1 }, { request: { ...REQUEST, address: 'a'.repeat(301) } }, { request: { ...REQUEST, package: 'a'.repeat(254) } }, { request: [REQUEST] }]) {
      const response = await handleControlRequest(stubBroker([], NOTHING), frameFor(APP), envelope('integrations.install', payload), undefined, undefined, ctx)
      expect(response, JSON.stringify(payload)).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(begin).not.toHaveBeenCalled()
  })

  it('takes a request with no package', async () => {
    const { host, begin } = hostAnswering('installed')
    const { package: _named, ...bare } = REQUEST
    const response = await handleControlRequest(stubBroker([], NOTHING), frameFor(APP), envelope('integrations.install', { request: bare }), undefined, undefined, { requestGrant: undefined, installHost: host })
    expect(response).toMatchObject({ ok: true, result: 'installed' })
    expect(begin.mock.calls[0]?.[0].request).toEqual(bare)
  })

  it('is unavailable when the browser has no host for it yet, and never a silent success', async () => {
    const response = await handleControlRequest(stubBroker([], NOTHING), frameFor(APP), envelope('integrations.install', { request: REQUEST }), undefined, undefined, { requestGrant: undefined })
    expect(response).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('reads the host at the moment of the call, so one wired after the context was built is used', async () => {
    const ctx: { requestGrant: undefined, installHost?: InstallHost } = { requestGrant: undefined }
    const { host } = hostAnswering('updated')
    ctx.installHost = host
    expect(await handleControlRequest(stubBroker([], NOTHING), frameFor(APP), envelope('integrations.install', { request: REQUEST }), undefined, undefined, ctx)).toMatchObject({ ok: true, result: 'updated' })
  })

  it('is abandoned with the call: the host is given a signal that its own budget ends', async () => {
    const seen: AbortSignal[] = []
    const host: InstallHost = { begin: async (call) => { seen.push(call.abandoned); return await new Promise(() => {}) } }
    const response = await handleControlRequest(stubBroker([], NOTHING), frameFor(APP), envelope('integrations.install', { request: REQUEST }, 20), undefined, undefined, { requestGrant: undefined, installHost: host })
    expect(response).toMatchObject({ ok: false })
    expect(seen[0]?.aborted).toBe(true)
  })
})
