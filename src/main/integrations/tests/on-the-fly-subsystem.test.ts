import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { App } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { createSubsystemContext, publishBroker, publishIntegrations, publishLoader, publishStandards } from '../../registry.js'
import type { SubsystemContext } from '../../registry.js'
import { createAccountSpecificGrants } from '../../wallet/account-specific-grant.js'
import type { AccountSpecificGrants } from '../../wallet/account-specific-grant.js'
import { createIntegrationsService } from '../integrations-service.js'
import { ORIGIN, installed, nodeDeclaration, profile } from './support.js'

// The wiring of the subsystem, not a stub built around the check it makes: the registry is the real service over a real profile, the choices are read from
// the file the subsystem reads, and what the broker is told to forget and what the wallet is told to drop are what the site's own integrations really do.
const wallet = vi.hoisted(() => ({ services: undefined as { accountSpecific: unknown } | undefined }))
vi.mock('electron', () => ({ app: { on: vi.fn() }, ipcMain: { on: vi.fn() } }))
vi.mock('../../wallet/wallet-subsystem.js', () => ({ walletServices: () => wallet.services }))

const { onTheFlySubsystem } = await import('../on-the-fly-subsystem.js')

const PRICE = `integration:${ORIGIN}#price`
const FUTURE = `integration:${ORIGIN}#future`
const HASH = 'a'.repeat(64)
const quiet = (): void => {}

const keptNaming = (id: string): string => `{"principal":"integration:${ORIGIN}#${id}","origin":"${ORIGIN}","declarationId":"${id}","type":"teleport","big":12345678901234567890}`
const keptNamingTheSite = `{"origin":"${ORIGIN}","type":"teleport","n":1.0}`
const choice = (id: string): Record<string, unknown> => ({ declarationId: id, declarationHash: HASH, name: id, codes: ['BTC_PRICE_0_1'] })

interface Started {
  readonly ctx: SubsystemContext
  readonly forgotten: string[]
  readonly accounts: AccountSpecificGrants
}

async function started (records: readonly string[], chosen: readonly string[], withInstalled: readonly string[] = []): Promise<Started> {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[${records.join(',')}]}`)
  writeFileSync(join(userData, 'integrations', 'on-the-fly.json'), JSON.stringify({ version: 1, sites: { [ORIGIN]: chosen.map(choice) } }))
  const integrations = createIntegrationsService({ userData, privateSession: false, log: quiet })
  for (const id of withInstalled) expect(integrations.install(installed(nodeDeclaration(id, ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1')).ok).toBe(true)
  const forgotten: string[] = []
  const accounts = createAccountSpecificGrants(null)
  wallet.services = { accountSpecific: accounts }
  const ctx = createSubsystemContext({ getPath: () => userData } as unknown as App)
  publishIntegrations(ctx, integrations)
  publishLoader(ctx, { pinFor: async () => undefined, readManifest: async () => ({ kind: 'none' }) } as never)
  publishStandards(ctx, {} as never)
  publishBroker(ctx, { use: { forgetPrincipal: (principal: string) => { forgotten.push(principal) }, endIntegrationVisit: quiet } } as never)
  await onTheFlySubsystem.afterReady?.(ctx)
  return { ctx, forgotten, accounts }
}

const accountGrant = (principal: string) => ({ principal, origin: ORIGIN, declarationHash: HASH, account: { entryId: 'e', accountId: 'a', label: 'Main' }, duration: 'remembered' as const })

describe('the sites\' own integrations, over a grants.json with a record this build cannot read', () => {
  it('forget takes back the grants of a chosen integration no record holds and leaves those of the one a kept record names', async () => {
    const { ctx, forgotten } = await started([keptNaming('price')], ['price', 'other'])
    await ctx.onTheFly?.forget(ORIGIN)
    expect(forgotten).toEqual([`integration:${ORIGIN}#other`])
  })

  it('forget leaves the grants of every integration of a site that a kept record names without naming one', async () => {
    const { ctx, forgotten } = await started([keptNamingTheSite], ['price', 'other'])
    await ctx.onTheFly?.forget(ORIGIN)
    expect(forgotten).toEqual([])
  })

  it('forget takes back the grants of a site no kept record names', async () => {
    const { ctx, forgotten } = await started([keptNaming('future')], ['price'])
    await ctx.onTheFly?.forget(ORIGIN)
    expect(forgotten).toEqual([PRICE])
    expect(FUTURE).not.toBe(PRICE)
  })

  it('reconcile drops the Account grant of an installed integration and leaves that of one a kept record names', async () => {
    const { ctx, accounts } = await started([keptNaming('price')], [], ['node'])
    const node = `integration:${ORIGIN}#node`
    expect(accounts.grant(accountGrant(PRICE))).toBe(true)
    expect(accounts.grant(accountGrant(node))).toBe(true)
    await ctx.onTheFly?.reconcile()
    expect(accounts.all().map((grant) => grant.principal)).toEqual([PRICE])
  })

  it('reconcile leaves the Account grants of a site whose kept record names no integration', async () => {
    const { ctx, accounts } = await started([keptNamingTheSite], [])
    expect(accounts.grant(accountGrant(PRICE))).toBe(true)
    await ctx.onTheFly?.reconcile()
    expect(accounts.all().map((grant) => grant.principal)).toEqual([PRICE])
  })
})
