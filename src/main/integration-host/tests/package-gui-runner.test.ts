import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { InternalCaller } from '../../pages/internal-ipc.js'
import type { SubsystemContext } from '../../registry.js'
import type { ShellServices } from '../../shell/shell-services.js'
import type { PackageGuiDeps } from '../package-gui.js'
import { packageGuiDomainFor } from '../package-gui-runner.js'

// The drawing is Electron's: only what the runner hands it is read here, so the drawing is replaced by one that keeps its deps.
const made: PackageGuiDeps[] = []
vi.mock('../package-gui.js', () => ({
  createPackageGui: (deps: PackageGuiDeps) => {
    made.push(deps)
    return { place: async () => ({ ok: true as const, view: 1 }), hide: () => {}, dispose: () => {} }
  }
}))

const caller = { page: 'package-gui', contents: { id: 7 } as unknown as WebContents } as InternalCaller
const services = { windows: {}, internalPages: { publish: vi.fn() } } as unknown as Pick<ShellServices, 'windows' | 'internalPages'>

/** A context with the few members the domain reads while it makes the drawing: no `standards`, which the runner never names. */
function contextOf (): SubsystemContext {
  return {
    app: { getPath: () => '/nowhere' },
    integrations: { entries: () => [], holdsUnreadable: () => false, privateSession: () => false },
    integrationHost: { start: vi.fn() },
    routes: { controller: { tunnelOf: vi.fn() } }
  } as unknown as SubsystemContext
}

beforeEach(() => { made.length = 0 })

describe('the packageGui domain over the running browser', () => {
  it('hands the drawing of a package page the getter it was given, and reads it at each opening', async () => {
    const opened = { openGui: vi.fn() }
    let published: typeof opened | undefined
    const channels = vi.fn(() => published)
    const domain = packageGuiDomainFor(contextOf(), services, channels)
    expect(await domain.handle({ type: 'place', rect: { x: 0, y: 64, width: 800, height: 500 } }, caller)).toEqual({ ok: true, view: 1 })
    expect(made).toHaveLength(1)
    // Nothing is published yet when the pages start: the getter answers nothing, then the hub once it is.
    expect(made[0]?.channels?.()).toBeUndefined()
    published = opened
    expect(made[0]?.channels?.()).toBe(opened)
    expect(channels).toHaveBeenCalledTimes(2)
  })

  it('answers unavailable while the hosts are not published, without asking for the channels', async () => {
    const ctx = { ...contextOf(), integrationHost: undefined } as unknown as SubsystemContext
    const channels = vi.fn(() => undefined)
    const domain = packageGuiDomainFor(ctx, services, channels)
    expect(await domain.handle({ type: 'place', rect: { x: 0, y: 64, width: 800, height: 500 } }, caller)).toEqual({ ok: false, reason: 'unavailable' })
    expect(made).toEqual([])
    expect(channels).not.toHaveBeenCalled()
  })
})
