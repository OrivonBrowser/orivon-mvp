import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { setState } from '../../../integrations/registry-edit.js'
import { integrationsDomain } from '../integrations-domain.js'
import type { IntegrationsDomainDeps } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { builtInExtensionIdOf, extensionsSource, UBLOCK_EXTENSION_ID, UBLOCK_ID } from '../builtins/extensions.js'
import { profile } from './support.js'

const caller = { page: 'integrations' as const, contents: {} as WebContents }
const REF = { id: UBLOCK_ID, key: 'extension' }

function open (privateSession = false): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession, log: () => {} })
  service.seedBuiltIns(extensionsSource())
  return service
}

function ask (service: IntegrationsService, extensions: IntegrationsDomainDeps['extensions']) {
  const remove: IntegrationsDomainDeps['remove'] = async (id) => {
    const result = service.uninstall(id)
    return result.ok ? { ok: true, bundleReleased: false } : { ok: false, reason: result.reason === 'unknown-entry' ? 'unknown' : result.reason as 'built-in' }
  }
  const domain = integrationsDomain({ service, modules: [], remove, ...(extensions === undefined ? {} : { extensions }) })
  return async (command: unknown): Promise<unknown> => await domain.handle(command, caller)
}

describe('the built-in rows that stand for an extension', () => {
  it('name the extension the row is, and no other row does', () => {
    const [row] = open().entries()
    expect(builtInExtensionIdOf(row)).toBe(UBLOCK_EXTENSION_ID)
    expect(builtInExtensionIdOf({ id: `chrome-extension://${UBLOCK_EXTENSION_ID}`, builtIn: false })).toBeUndefined()
    expect(builtInExtensionIdOf({ id: 'builtin:newtab', builtIn: true })).toBeUndefined()
    expect(builtInExtensionIdOf(undefined)).toBeUndefined()
  })
})

describe('the integrations domain: the row of uBlock Origin', () => {
  const equipped = () => {
    const setEnabled = vi.fn(async () => {})
    const turnOnBundled = vi.fn(async () => true)
    const uninstall = vi.fn(async () => {})
    return { setEnabled, turnOnBundled, uninstall }
  }

  it('turns the extension off and on itself, leaving the row to follow it, and adds it back when the person removed it', async () => {
    const calls = equipped()
    const service = open()
    const send = ask(service, calls)
    expect(await send({ type: 'setState', ...REF, state: 'off' })).toEqual({ ok: true })
    expect(calls.setEnabled).toHaveBeenCalledWith(UBLOCK_EXTENSION_ID, false)
    expect(await send({ type: 'setState', ...REF, state: 'on' })).toEqual({ ok: true })
    expect(calls.turnOnBundled).toHaveBeenCalledWith(UBLOCK_EXTENSION_ID)
    expect(calls.uninstall).not.toHaveBeenCalled()
  })

  it('says so when the extension could not be put back, and leaves the row where the extension is', async () => {
    const calls = { ...equipped(), turnOnBundled: vi.fn(async () => false) }
    const service = open()
    expect(service.change((rows) => setState(rows, REF, 'off')).ok).toBe(true)
    expect(await ask(service, calls)({ type: 'setState', ...REF, state: 'on' })).toEqual({ ok: false, reason: 'not-saved' })
    expect(service.entries().find((row) => row.id === UBLOCK_ID)?.state).toBe('off')
  })

  it('reports a switch that throws as not saved', async () => {
    const calls = { ...equipped(), setEnabled: vi.fn(async () => { throw new Error('gone') }) }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await ask(open(), calls)({ type: 'setState', ...REF, state: 'off' })).toEqual({ ok: false, reason: 'not-saved' })
    warn.mockRestore()
  })

  it('refuses a state it has no meaning for, a private window, and a build without the means', async () => {
    const calls = equipped()
    expect(await ask(open(), calls)({ type: 'setState', ...REF, state: 'ask' })).toEqual({ ok: false, reason: 'wrong-state' })
    expect(await ask(open(true), calls)({ type: 'setState', ...REF, state: 'on' })).toEqual({ ok: false, reason: 'private-session' })
    expect(await ask(open(), undefined)({ type: 'setState', ...REF, state: 'on' })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await ask(open(), { setEnabled: calls.setEnabled, uninstall: calls.uninstall })({ type: 'setState', ...REF, state: 'on' })).toEqual({ ok: false, reason: 'unavailable' })
    expect(calls.setEnabled).not.toHaveBeenCalled()
    expect(calls.turnOnBundled).not.toHaveBeenCalled()
  })

  it('leaves the private-window switch to the extension, so the row refuses to set it', async () => {
    const calls = equipped()
    expect(await ask(open(), calls)({ type: 'setPrivateWindows', id: UBLOCK_ID, allowed: true })).toEqual({ ok: false, reason: 'wrong-state' })
    expect(await ask(open(), calls)({ type: 'setPrivateWindows', id: UBLOCK_ID, allowed: false })).toEqual({ ok: false, reason: 'wrong-state' })
  })

  it('is never removed: the row is a built-in, so the extension is removed on the extensions page and the row stays', async () => {
    const calls = equipped()
    const service = open()
    const send = ask(service, calls)
    expect(await send({ type: 'remove', id: UBLOCK_ID })).toEqual({ ok: false, reason: 'built-in' })
    expect(calls.uninstall).not.toHaveBeenCalled()
    expect(service.entries().some((row) => row.id === UBLOCK_ID)).toBe(true)
  })
})
