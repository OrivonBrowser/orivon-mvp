import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { App } from 'electron'
import { afterEach, describe, expect, it } from 'vitest'
import { createSubsystemContext, runAfterReady } from '../../registry.js'
import { createIntegrationsService } from '../integrations-service.js'
import { writePrivateSource } from '../private-follow.js'
import { createIntegrationsSubsystem, integrationsSubsystem } from '../integrations-subsystem.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { KEPT_RECORDS_NOTE } from '../kept-words.js'
import { ORIGIN, builtIn, grantFor, installed, nodeDeclaration, profile } from './support.js'

const appAt = (userData: string): App => ({ getPath: (name: string) => name === 'userData' ? userData : '' }) as unknown as App

afterEach(() => { setProblemNoter(() => undefined) })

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
    const ids = ctx.integrations?.entries().map((entry) => entry.id)
    expect(ids).toEqual(expect.arrayContaining(['builtin:load-https', 'builtin:socks5', 'builtin:newtab']))
    // The IPFS node, its loading rows and the Ethereum light client are rows of the packets that hold them, added by the first start from the packets and never built-ins.
    expect(ids).not.toContain('builtin:ipfs-node')
    expect(ids).not.toContain('builtin:load-ipfs-node')
    expect(ids).not.toContain('builtin:load-ipfs-gateways')
    expect(ids).not.toContain('builtin:helios')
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

  it('ends, in a private session, what the profile it was copied from has ended since the copy, before anything else starts', async () => {
    const from = profile()
    const into = profile()
    const node = nodeDeclaration('node', ['IPFS_0_1'])
    const source = createIntegrationsService({ userData: from, privateSession: false, log: () => {} })
    expect(source.install(installed(node, 'IPFS_0_1')).ok).toBe(true)
    source.setPrivateWindows(`${ORIGIN}#node`, true)
    source.grants.put(grantFor(node))
    mkdirSync(join(into, 'integrations'), { recursive: true })
    for (const name of ['installed.json', 'grants.json']) copyFileSync(join(from, 'integrations', name), join(into, 'integrations', name))
    writePrivateSource(into, from)
    source.uninstall(`${ORIGIN}#node`)
    const ctx = createSubsystemContext(appAt(into), true)
    expect(await runAfterReady([integrationsSubsystem], ctx)).toEqual([])
    expect(ctx.integrations?.entries().filter((entry) => !entry.builtIn).map((entry) => entry.state)).toEqual(['off'])
  })

  it('notes in the report, at the start, that records it cannot read are kept, and notes nothing when none is', async () => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { if (problem.code !== 'kept-grants') noted.push(problem); return String(noted.length).padStart(16, '0') })
    const clean = createSubsystemContext(appAt(profile()))
    await runAfterReady([integrationsSubsystem], clean)
    expect(noted).toEqual([])
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[{ "principal": "integration:${ORIGIN}#future", "origin": "${ORIGIN}", "declarationId": "future", "type": "teleport", "big": 12345678901234567890 }]}`)
    await runAfterReady([integrationsSubsystem], createSubsystemContext(appAt(userData)))
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', summary: KEPT_RECORDS_NOTE, code: 'grants-kept' })
    expect(noted[0]?.detail).not.toContain(ORIGIN)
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
