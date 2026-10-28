import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { App } from 'electron'
import { describe, expect, it } from 'vitest'
import { createSubsystemContext, runAfterReady } from '../../registry.js'
import { createIntegrationsService } from '../integrations-service.js'
import { createIntegrationsSubsystem, integrationsSubsystem } from '../integrations-subsystem.js'
import { builtIn, installed, nodeDeclaration, profile } from './support.js'

const appAt = (userData: string): App => ({ getPath: (name: string) => name === 'userData' ? userData : '' }) as unknown as App

describe('the integrations subsystem', () => {
  it('publishes the registry of the profile as ctx.integrations', async () => {
    const userData = profile()
    const ctx = createSubsystemContext(appAt(userData))
    expect(ctx.integrations).toBeUndefined()
    expect(await runAfterReady([integrationsSubsystem], ctx)).toEqual([])
    const service = ctx.integrations
    expect(service?.privateSession).toBe(false)
    service?.seedBuiltIns([builtIn('ipfs-node', 'network-node', 'IPFS_0_1')])
    expect(service?.install(installed(nodeDeclaration('node', ['IPFS_0_1']), 'IPFS_0_1')).ok).toBe(true)
    expect(readdirSync(join(userData, 'integrations')).sort()).toEqual(['builtins.json', 'installed.json'])
  })

  it('registers the built-ins this build ships, and none of them is written until the person changes something', async () => {
    const userData = profile()
    const ctx = createSubsystemContext(appAt(userData))
    await runAfterReady([integrationsSubsystem], ctx)
    expect(ctx.integrations?.entries().map((entry) => entry.id)).toEqual(expect.arrayContaining(['builtin:ipfs-node', 'builtin:helios', 'builtin:ens', 'builtin:nym', 'builtin:newtab']))
    expect(ctx.integrations?.entries().every((entry) => entry.builtIn)).toBe(true)
    expect(existsSync(join(userData, 'integrations'))).toBe(false)
  })

  it('publishes a registry that keeps its changes in memory when the process is a private session', async () => {
    const userData = profile()
    const ctx = createSubsystemContext(appAt(userData), true)
    expect(await runAfterReady([integrationsSubsystem], ctx)).toEqual([])
    expect(ctx.integrations?.privateSession).toBe(true)
    ctx.integrations?.seedBuiltIns([builtIn('ipfs-node', 'network-node', 'IPFS_0_1')])
    expect(existsSync(join(userData, 'integrations'))).toBe(false)
  })

  it('cannot be published twice', async () => {
    const ctx = createSubsystemContext(appAt(profile()))
    await runAfterReady([integrationsSubsystem], ctx)
    const failures = await runAfterReady([integrationsSubsystem], ctx)
    expect(failures).toHaveLength(1)
    expect(String(failures[0]?.error)).toContain('already published')
  })

  it('publishes what it is made to make', async () => {
    const made = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const ctx = createSubsystemContext(appAt(profile()))
    await runAfterReady([createIntegrationsSubsystem(() => made)], ctx)
    expect(ctx.integrations).toBe(made)
  })
})
