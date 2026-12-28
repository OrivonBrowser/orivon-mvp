import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// test:changed reads src/main/subsystems.ts

// The order of `subsystems.ts` is read from its text: importing the list would start every subsystem's module.
const text = readFileSync(new URL('../subsystems.ts', import.meta.url), 'utf8')
const listed = text.slice(text.indexOf('export const subsystems'))
const at = (name: string): number => listed.search(new RegExp(`^\\s*${name},?(\\s|$)`, 'm'))

describe('the order subsystems start in', () => {
  it('has the route ahead of the extensions, so the default session follows the whole-browser tunnel before the first extension loads into it', () => {
    expect(at('routeSubsystem')).toBeGreaterThan(-1)
    expect(at('extensionsSubsystem')).toBeGreaterThan(-1)
    expect(at('routeSubsystem')).toBeLessThan(at('extensionsSubsystem'))
  })

  it('has the verifier ahead of the extensions too, as its own request listener must exist before any extension loads', () => {
    expect(at('verifierSubsystem')).toBeLessThan(at('extensionsSubsystem'))
  })

  it('keeps the route above the broker, which reads what it publishes', () => {
    expect(at('routeSubsystem')).toBeLessThan(at('brokerIpcSubsystem'))
  })

  it('has the standards ahead of the broker, which reads what they publish', () => {
    expect(at('standardsSubsystem')).toBeGreaterThan(-1)
    expect(at('standardsSubsystem')).toBeLessThan(at('brokerIpcSubsystem'))
  })

  it('keeps the registry of integrations above the broker, which subscribes to it once, as it is built, to end a listener on a port an installed integration comes to declare', () => {
    expect(at('integrationsSubsystem')).toBeGreaterThan(-1)
    expect(at('integrationsSubsystem')).toBeLessThan(at('brokerIpcSubsystem'))
  })

  it('has the code-grant question below the broker and the standards it reads', () => {
    expect(at('codeGrantSubsystem')).toBeGreaterThan(-1)
    expect(at('codeGrantSubsystem')).toBeGreaterThan(at('brokerIpcSubsystem'))
    expect(at('codeGrantSubsystem')).toBeGreaterThan(at('standardsSubsystem'))
  })

  it('has the registry of integrations high in the list, where it reads neither the broker nor the loader, and the name router fed from it right below', () => {
    expect(at('integrationsSubsystem')).toBeGreaterThan(-1)
    expect(at('nameRouterSubsystem')).toBeGreaterThan(at('integrationsSubsystem'))
  })

  it('opens the record of found domains between the registry it reads and the name router it feeds', () => {
    expect(at('foundDomainsSubsystem')).toBeGreaterThan(at('integrationsSubsystem'))
    expect(at('foundDomainsSubsystem')).toBeLessThan(at('nameRouterSubsystem'))
  })

  it('lists the name resolvers the build carries as not added after the registry it reads and before the name router\'s first feed, so no namespace is open while the packets are read', () => {
    expect(at('pendingSeedSubsystem')).toBeGreaterThan(at('integrationsSubsystem'))
    expect(at('pendingSeedSubsystem')).toBeLessThan(at('nameRouterSubsystem'))
  })

  it('records the domains a proxy resolves below the routes it asks how a session leaves and the record it writes', () => {
    expect(at('foundDiscoverySubsystem')).toBeGreaterThan(at('routeSubsystem'))
    expect(at('foundDiscoverySubsystem')).toBeGreaterThan(at('foundDomainsSubsystem'))
  })

  it('feeds the name router before anything that applies a route, starts the verifier host or serves an app allowed before a restart again reads it: each asks which path a name takes, and an unfed router answers the engine\'s for every name', () => {
    for (const reader of ['permissionGateSubsystem', 'verifierSubsystem', 'nameOutcomeSubsystem', 'routeSubsystem', 'extensionsSubsystem', 'loaderSubsystem', 'appInstallSubsystem']) {
      expect(at(reader), reader).toBeGreaterThan(-1)
      expect(at('nameRouterSubsystem'), reader).toBeLessThan(at(reader))
    }
  })

  it('lists the apps allowed before a restart, served again in the tail, below the loader\'s restore of the pinned apps, the route that settles the sessions and the extensions: afterWindow hooks run in list order', () => {
    expect(at('appInstallSubsystem')).toBeGreaterThan(at('loaderSubsystem'))
    expect(at('appInstallSubsystem')).toBeGreaterThan(at('routeSubsystem'))
    expect(at('appInstallSubsystem')).toBeGreaterThan(at('extensionsSubsystem'))
  })

  it('has the wallet below the broker, which the packages that sign through it read', () => {
    expect(at('walletSubsystem')).toBeGreaterThan(-1)
    expect(at('walletSubsystem')).toBeGreaterThan(at('brokerIpcSubsystem'))
  })

  it('prepares the pinned apps the loader restores at start-up with the website workers cleared and their scripts guarded', () => {
    expect(at('websiteWorkersSubsystem')).toBeGreaterThan(-1)
    expect(at('websiteWorkersSubsystem')).toBeLessThan(at('loaderSubsystem'))
    expect(at('websiteWorkersSubsystem')).toBeGreaterThan(at('routeSubsystem'))
  })
})
