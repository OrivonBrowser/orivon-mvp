import type { App } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { createSubsystemContext, publishExtensions, runAfterReady, runBeforeQuit } from '../../registry.js'
import type { ExtensionsApi } from '../../extensions/extensions-subsystem.js'
import { createIntegrationsService } from '../integrations-service.js'
import { REVOCATION_ADDRESS } from '../revocation-feed.js'
import type { RevocationFeed, RevocationFeedDeps } from '../revocation-feed.js'
import { createRevocationSubsystem } from '../revocation-subsystem.js'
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
