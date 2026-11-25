// app.clientId and integrations.installed's control-channel wiring: the grant check that comes before any read of the browser, what the reads'
// answers and refusals look like across the channel, and that no payload reaches them. The answers themselves are
// src/main/browser-reads/tests/'s job; the grant against a real broker is ../../tests/'s.

import { describe, expect, it } from 'vitest'
import type { InstalledPackage } from '../../../contracts/index.js'
import { fail } from '../../errors.js'
import { handleControlRequest } from '../ipc.js'
import type { BrokerCall } from './ipc.test-helpers.js'
import { APP, envelope, frameFor, stubBroker } from './ipc.test-helpers.js'

const HELD = (kind: string) => ({ heldSync: (_origin: string, capability: string) => capability === kind })
const NOTHING = { heldSync: () => false }
const LIST: readonly InstalledPackage[] = [{ package: 'orivon.ipfs', name: 'IPFS', types: ['network-node'], members: 1, builtIn: true }]

describe('integrations.installed', () => {
  it('answers the list once integrations.list is held, asking the broker about the sender-frame origin', async () => {
    const calls: BrokerCall[] = []
    const ctx = { requestGrant: undefined, installedIntegrations: async () => LIST }
    const response = await handleControlRequest(stubBroker(calls, HELD('integrations.list')), frameFor(APP), envelope('integrations.installed', undefined), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: true, result: LIST })
    expect(calls).toEqual([{ method: 'app.heldSync', origin: APP, args: 'integrations.list' }])
  })

  it('refuses denied without the grant, and never reads the list', async () => {
    let read = 0
    const ctx = { requestGrant: undefined, installedIntegrations: async () => { read += 1; return LIST } }
    const response = await handleControlRequest(stubBroker([], NOTHING), frameFor(APP), envelope('integrations.installed', undefined), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'denied', message: expect.any(String) })
    expect(read).toBe(0)
  })

  it('does not take another kind\'s grant for its own: install.id does not open the list', async () => {
    const ctx = { requestGrant: undefined, installedIntegrations: async () => LIST }
    const response = await handleControlRequest(stubBroker([], HELD('install.id')), frameFor(APP), envelope('integrations.installed', undefined), undefined, undefined, ctx)
    expect(response).toMatchObject({ ok: false, code: 'denied' })
  })

  it('crosses the list\'s unavailable refusal (a private window) as the closed code, once granted', async () => {
    const ctx = { requestGrant: undefined, installedIntegrations: async () => { throw fail('unavailable', 'the installed list is not available in a private window') } }
    const response = await handleControlRequest(stubBroker([], HELD('integrations.list')), frameFor(APP), envelope('integrations.installed', undefined), undefined, undefined, ctx)
    expect(response).toEqual({ id: 'req-1', ok: false, code: 'unavailable', message: 'the installed list is not available in a private window' })
  })

  it('fails internal when the list was never wired, instead of answering for it', async () => {
    const response = await handleControlRequest(stubBroker([], HELD('integrations.list')), frameFor(APP), envelope('integrations.installed', undefined), undefined, undefined, { requestGrant: undefined })
    expect(response).toMatchObject({ ok: false, code: 'internal' })
  })
})

describe('app.clientId', () => {
  it('asks the lookup with the sender-frame origin once install.id is held, and answers what it gives', async () => {
    const calls: BrokerCall[] = []
    const asked: string[] = []
    const ctx = { requestGrant: undefined, clientId: async (origin: string) => { asked.push(origin); return 'ab'.repeat(32) } }
    const response = await handleControlRequest(stubBroker(calls, HELD('install.id')), frameFor(APP), envelope('app.clientId', undefined), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: true, result: 'ab'.repeat(32) })
    expect(asked).toEqual([APP])
    expect(calls).toEqual([{ method: 'app.heldSync', origin: APP, args: 'install.id' }])
  })

  it('refuses denied without the grant, and never reaches the lookup, so a site that was not granted learns nothing of the statistics', async () => {
    const asked: string[] = []
    const ctx = { requestGrant: undefined, clientId: async (origin: string) => { asked.push(origin); throw fail('unavailable', 'off') } }
    const response = await handleControlRequest(stubBroker([], NOTHING), frameFor(APP), envelope('app.clientId', undefined), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'denied', message: expect.any(String) })
    expect(asked).toEqual([])
  })

  it('does not take another kind\'s grant for its own: integrations.list does not give the id', async () => {
    const ctx = { requestGrant: undefined, clientId: async () => 'ab'.repeat(32) }
    const response = await handleControlRequest(stubBroker([], HELD('integrations.list')), frameFor(APP), envelope('app.clientId', undefined), undefined, undefined, ctx)
    expect(response).toMatchObject({ ok: false, code: 'denied' })
  })

  it('crosses the lookup\'s unavailable refusal as the closed code, once granted', async () => {
    const ctx = { requestGrant: undefined, clientId: async () => { throw fail('unavailable', 'this computer has no id for this site now') } }
    const response = await handleControlRequest(stubBroker([], HELD('install.id')), frameFor(APP), envelope('app.clientId', undefined), undefined, undefined, ctx)
    expect(response).toEqual({ id: 'req-1', ok: false, code: 'unavailable', message: 'this computer has no id for this site now' })
  })

  it('fails internal when the lookup was never wired', async () => {
    const response = await handleControlRequest(stubBroker([], HELD('install.id')), frameFor(APP), envelope('app.clientId', undefined), undefined, undefined, { requestGrant: undefined })
    expect(response).toMatchObject({ ok: false, code: 'internal' })
  })
})
