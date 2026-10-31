import { describe, expect, it } from 'vitest'
import type { App } from 'electron'
import { createSubsystemContext, criticalFailureMessage, runAfterReady } from '../../registry.js'
import { createLiveRegistry } from '../live-registry.js'
import { createStandardsService } from '../standards-service.js'
import { createStandardsSubsystem, standardsSubsystem } from '../standards-subsystem.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { StandardModule } from '../../../standards/module-format.js'

const fakeApp = {} as unknown as App

describe('the standards subsystem', () => {
  it('publishes the service as ctx.standards, with the official modules in it', async () => {
    const ctx = createSubsystemContext(fakeApp)
    expect(ctx.standards).toBeUndefined()
    const failures = await runAfterReady([standardsSubsystem], ctx)
    expect(failures).toEqual([])
    expect(ctx.standards?.view.list().map((module) => module.code).sort()).toEqual(OFFICIAL_MODULES.map((module) => module.code).sort())
  })

  it('is critical, and a pin mismatch becomes a failure that stops the launch', async () => {
    const edited = { ...OFFICIAL_MODULES[0], title: 'Another title' } as StandardModule
    const ctx = createSubsystemContext(fakeApp)
    const subsystem = createStandardsSubsystem(() => createStandardsService({ registry: createLiveRegistry([edited]) }))
    expect(subsystem.critical).toBe(true)
    const failures = await runAfterReady([subsystem], ctx)
    expect(ctx.standards).toBeUndefined()
    expect(criticalFailureMessage(failures)).toContain('differ from their pinned hashes')
  })

  it('cannot be published twice', async () => {
    const ctx = createSubsystemContext(fakeApp)
    await runAfterReady([standardsSubsystem], ctx)
    const failures = await runAfterReady([standardsSubsystem], ctx)
    expect(failures).toHaveLength(1)
    expect(String(failures[0]?.error)).toContain('already published')
  })
})
