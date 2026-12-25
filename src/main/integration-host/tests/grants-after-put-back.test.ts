// The integration host's watch over an Account's device grant, when the installed integrations are put back after the watch first read the grants: web pages give up waiting for the
// putting back, the browser starts the background hosts, and only then does the Account's grant come back. A revocation after that still closes its panel.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { App } from 'electron'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration } from '../../../contracts/index.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, grantFor, installed, profile } from '../../integrations/tests/support.js'

const userData = mkdtempSync(join(tmpdir(), 'orivon-grants-after-'))
const closed = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({ app: { getPath: () => userData, getName: () => 'orivon' }, MessageChannelMain: class {}, session: {}, webContents: {}, WebContentsView: class {}, dialog: {}, BaseWindow: class {}, BrowserWindow: class {}, ipcMain: {}, utilityProcess: {}, net: {}, protocol: {}, shell: {}, Menu: {}, screen: {}, nativeTheme: {}, nativeImage: {}, clipboard: {}, safeStorage: {}, powerMonitor: {}, systemPreferences: {} }))
vi.mock('../panel-view.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../panel-view.js')>(), closePanelsOf: closed }))

const { createIntegrationHostSubsystem } = await import('../integration-host-subsystem.js')
const { createSubsystemContext, publishIntegrations, publishRoutes, publishBroker } = await import('../../registry.js')
const { publishIntegrationInstall } = await import('../../registry-integrations.js')

const DESCRIPTOR = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const account: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [DESCRIPTOR], capabilities: { devices: { hid: [{ vendorId: 0x2c97 }] } } }

describe('the grants of an Account, when the installed integrations are put back late', () => {
  it('are read again when the putting back ends, so a later revocation closes its panel', async () => {
    const principal = integrationPrincipal(ORIGIN, 'ledger') ?? ''
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    expect(service.install(installed(account, 'account')).ok).toBe(true)
    service.grants.put(grantFor(account, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }] }))
    let held = false
    const ledger: Array<(origin: string, scope?: 'code') => void> = []
    const ctx = createSubsystemContext({ getPath: () => userData, getName: () => 'orivon' } as unknown as App, false)
    publishIntegrations(ctx, service)
    publishRoutes(ctx, { hub: { onChange: () => () => {}, routeVia: () => undefined }, controller: {}, onHostsMoved: () => () => {} } as never)
    await createIntegrationHostSubsystem().afterReady?.(ctx)
    publishBroker(ctx, {
      onGrantsChanged: (listener: (origin: string, scope?: 'code') => void) => { ledger.push(listener); return () => {} },
      app: { grantedPatternsSync: (_who: string, kind: string) => held && kind === 'devices.hid' ? ['vendor=2c97'] : undefined, isRegisteredSync: () => held, onListenersChanged: () => () => {} },
      revokeIntegrations: async () => {}
    } as never)
    let finish: () => void = () => {}
    const putBack = new Promise<void>((resolve) => { finish = resolve })
    publishIntegrationInstall(ctx, { putBack } as never)
    // What `webContentReady` starts, after web pages gave up on the putting back.
    await ctx.integrationHost?.launch()
    held = true
    finish()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(closed).not.toHaveBeenCalled()
    held = false
    for (const listener of ledger) listener(principal)
    expect(closed).toHaveBeenCalledWith(principal)
  })
})
