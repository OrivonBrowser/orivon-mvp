import type { App } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { createSubsystemContext, publishExtensions, runAfterReady, runBeforeQuit } from '../../registry.js'
import type { ExtensionsApi } from '../../extensions/extensions-subsystem.js'
import { createIntegrationsService } from '../integrations-service.js'
import { REVOCATION_ADDRESS } from '../revocation-feed.js'
import type { RevocationFeed, RevocationFeedDeps } from '../revocation-feed.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createRevocationSubsystem, provenByShipped } from '../revocation-subsystem.js'
import { revocationSource } from '../revocation-test-seam.js'
import { createIntegrationsSubsystem } from '../integrations-subsystem.js'
import { profile } from './support.js'

const appAt = (userData: string): App => ({ getPath: () => userData }) as unknown as App

async function started (privateSession: boolean) {
  const userData = profile()
  const ctx = createSubsystemContext(appAt(userData), privateSession)
  await runAfterReady([createIntegrationsSubsystem(() => createIntegrationsService({ userData, privateSession, log: () => {} }))], ctx)
  const stop = vi.fn()
  const starts: RevocationFeedDeps[] = []
  const subsystem = createRevocationSubsystem((deps): RevocationFeed => { starts.push(deps); return { check: async () => 'current', stop } })
  const failures = await runAfterReady([subsystem], ctx)
  return { userData, ctx, starts, stop, subsystem, failures }
}

describe('the revocation subsystem', () => {
  it('starts the feed for a normal window, at the fixed name, with the registry of the profile', async () => {
    const { userData, ctx, starts, failures } = await started(false)
    expect(failures).toEqual([])
    expect(starts).toHaveLength(1)
    expect(starts[0]?.address).toBe(REVOCATION_ADDRESS)
    expect(starts[0]?.userData).toBe(userData)
    expect(starts[0]?.integrations).toBe(ctx.integrations)
  })

  it('has the extensions it turned off switched off at once, as it does the standards', async () => {
    const { ctx, starts } = await started(false)
    const turnOffRevoked = vi.fn(async () => ['abcdefghijklmnopabcdefghijklmnop'])
    publishExtensions(ctx, { turnOffRevoked } as unknown as ExtensionsApi)
    starts[0]?.onTaken?.({ issued: 1, entries: [] })
    expect(turnOffRevoked).toHaveBeenCalledTimes(1)
  })

  it('starts nothing in a private session, and so fetches nothing', async () => {
    const { starts, failures } = await started(true)
    expect(failures).toEqual([])
    expect(starts).toEqual([])
  })

  it('stops the feed when the browser quits', async () => {
    const { stop, subsystem } = await started(false)
    await runBeforeQuit([subsystem])
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('does not fail a start that has no registry', async () => {
    const ctx = createSubsystemContext(appAt(profile()), false)
    const starts: RevocationFeedDeps[] = []
    const failures = await runAfterReady([createRevocationSubsystem((deps) => { starts.push(deps); return { check: async () => 'current', stop: () => {} } })], ctx)
    expect(failures).toEqual([])
    expect(starts).toEqual([])
  })
})

describe('where a run asks for the list', () => {
  it('is the fixed name in an ordinary build, whatever the environment holds', () => {
    expect(revocationSource({ ORIVON_TEST_REVOCATIONS_URL: 'http://127.0.0.1:1/revocations.json' })).toEqual({ address: REVOCATION_ADDRESS })
    expect(revocationSource({})).toEqual({ address: REVOCATION_ADDRESS })
  })
})

describe('who may vouch for a fetched list', () => {
  const row = (id: string, more: Record<string, unknown> = {}): IntegrationEntry => ({ id, type: 'network-node', key: 'ETH_NET_0_1', state: 'on', builtIn: false, origin: id.split('#')[0], ...more }) as unknown as IntegrationEntry
  const resolver = row('https://ships.example#ens', { type: 'name-resolution', key: 'eth', declaration: { type: 'name-resolution', uses: [{ code: 'ETH_NET_0_1_READONLY' }] } })
  const node = row('https://ships.example#node')
  const reader = row('https://ships.example#ipfs@ipfs', { type: 'protocol', key: 'ipfs' })
  const strange = row('https://added.example#node')
  const own = (entry: IntegrationEntry): boolean => entry.origin === 'https://ships.example'
  const by = (entry: IntegrationEntry): { row: string, name: string } => ({ row: entry.id, name: 'a name' })
  const evidence = (more: Record<string, unknown> = {}): Parameters<typeof provenByShipped>[0] => ({ nameProven: true, resolvedBy: by(resolver), provedBy: [by(node)], loadedFrom: { checkedBy: by(reader), via: { row: 'a handle', name: 'a name' } }, ...more }) as unknown as Parameters<typeof provenByShipped>[0]
  const rows = [resolver, node, reader, strange]

  it('is what came with the browser, for the name, the node it was read through and the content', () => {
    expect(provenByShipped(evidence(), rows, own)).toBe(true)
    expect(provenByShipped(evidence({ nameProven: false }), rows, own)).toBe(false)
    expect(provenByShipped(undefined, rows, own)).toBe(false)
  })

  it('is no integration that was added, whatever it says of its own proof', () => {
    expect(provenByShipped(evidence({ resolvedBy: by(strange) }), rows, own)).toBe(false)
    expect(provenByShipped(evidence({ provedBy: [by(node), by(strange)] }), rows, own)).toBe(false)
    expect(provenByShipped(evidence({ loadedFrom: { checkedBy: by(strange) } }), rows, own)).toBe(false)
  })

  describe('of a name that holds a key', () => {
    const byKey = (more: Record<string, unknown> = {}): Parameters<typeof provenByShipped>[0] => evidence({ nameProven: false, keyProven: true, loadedFrom: {}, readBy: by(reader), ...more })

    it('is what came with the browser, for the name, the node and the reader that checked the signature of the key', () => {
      expect(provenByShipped(byKey(), rows, own)).toBe(true)
    })

    it('is no added reader, node or resolver, and no key whose reader is not named', () => {
      expect(provenByShipped(byKey({ readBy: by(strange) }), rows, own)).toBe(false)
      expect(provenByShipped(byKey({ readBy: { row: '', name: 'a reader no longer held' } }), rows, own)).toBe(false)
      expect(provenByShipped(byKey({ readBy: undefined }), rows, own)).toBe(false)
      expect(provenByShipped(byKey({ provedBy: [by(strange)] }), rows, own)).toBe(false)
      expect(provenByShipped(byKey({ resolvedBy: by(strange) }), rows, own)).toBe(false)
    })

    it('is not a key a name nobody proved holds', () => {
      expect(provenByShipped(byKey({ keyProven: undefined }), rows, own)).toBe(false)
    })
  })

  it('is no resolver that names no node, while an added node answers the code it reads through', () => {
    const cached = evidence({ provedBy: undefined, readersUnnamed: true })
    expect(provenByShipped(cached, rows, own)).toBe(false)
    expect(provenByShipped(cached, [resolver, node, reader, { ...strange, state: 'off' }], own)).toBe(true)
    expect(provenByShipped(cached, [resolver, node, reader, { ...strange, key: 'IPFS_0_1' }], own)).toBe(true)
  })
})
