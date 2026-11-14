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

  it('has the code-grant question below the broker and the standards it reads', () => {
    expect(at('codeGrantSubsystem')).toBeGreaterThan(-1)
    expect(at('codeGrantSubsystem')).toBeGreaterThan(at('brokerIpcSubsystem'))
    expect(at('codeGrantSubsystem')).toBeGreaterThan(at('standardsSubsystem'))
  })

  it('has the registry of integrations below the loader, which the packages that install through both read', () => {
    expect(at('integrationsSubsystem')).toBeGreaterThan(-1)
    expect(at('integrationsSubsystem')).toBeGreaterThan(at('loaderSubsystem'))
  })

  it('feeds the name router right below the registry of integrations, above the install that serves an app allowed before a restart again at start, which reads it', () => {
    expect(at('nameRouterSubsystem')).toBeGreaterThan(at('integrationsSubsystem'))
    expect(at('nameRouterSubsystem')).toBeLessThan(at('appInstallSubsystem'))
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
