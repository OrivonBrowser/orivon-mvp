import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { holdsPrincipal, keptByNamedRecord, keptPrincipal } from '../held-principal.js'
import { createIntegrationsService } from '../integrations-service.js'
import { ORIGIN, OTHER_ORIGIN, installed, nodeDeclaration, profile } from './support.js'

// Which integration principals a Delete or Clear data leaves alone for a record this build cannot read: those a record that names the site holds, never
// those that only a record naming no site holds. Both keep the integration from running on the fly.
const quiet = (): void => {}
const NO_SITE = '{"type":"teleport","n":1.0}'
const SITE_ONLY = `{"origin":"${ORIGIN}","type":"teleport","n":1.0}`
const NAMING = (id: string): string => `{"principal":"integration:${ORIGIN}#${id}","origin":"${ORIGIN}","declarationId":"${id}","type":"teleport","n":1.0}`
const principalOf = (id: string, origin = ORIGIN): `integration:${string}` => `integration:${origin}#${id}`

function serviceOver (records: readonly string[], withInstalled: readonly string[] = []): ReturnType<typeof createIntegrationsService> {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  const before = createIntegrationsService({ userData, privateSession: false, log: quiet })
  for (const id of withInstalled) expect(before.install(installed(nodeDeclaration(id, ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1')).ok).toBe(true)
  writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[${records.join(',')}]}`)
  return createIntegrationsService({ userData, privateSession: false, log: quiet })
}

const NAMELESS_ROW = '{"type":"teleport"}'
const NAMING_ROW = (id: string): string => `{"id":"${ORIGIN}#${id}","origin":"${ORIGIN}","type":"teleport"}`

function serviceOverRows (rows: readonly string[]): ReturnType<typeof createIntegrationsService> {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(join(userData, 'integrations', 'installed.json'), `{"version":1,"entries":[${rows.join(',')}]}`)
  return createIntegrationsService({ userData, privateSession: false, log: quiet })
}

describe('an integration held by a record this build cannot read that names its site', () => {
  it('is the one a record names, and every integration of the site when a record names the site and no integration', () => {
    const naming = serviceOver([NAMING('future')])
    expect(keptByNamedRecord(naming, principalOf('future'))).toBe(true)
    expect(keptByNamedRecord(naming, principalOf('other'))).toBe(false)
    const site = serviceOver([SITE_ONLY])
    expect(keptByNamedRecord(site, principalOf('anything'))).toBe(true)
    expect(keptByNamedRecord(site, principalOf('anything', OTHER_ORIGIN))).toBe(false)
  })

  it('is no integration that a record naming no site holds, though that record keeps every one of them from running', () => {
    const service = serviceOver([NO_SITE])
    for (const principal of [principalOf('price'), principalOf('price', OTHER_ORIGIN)]) {
      expect(keptByNamedRecord(service, principal)).toBe(false)
      expect(keptPrincipal(service, principal)).toBe(true)
      expect(holdsPrincipal(service, principal)).toBe(true)
    }
  })

  it('is no installed integration, and a record that names no site beside one that does holds only what the named one does', () => {
    const service = serviceOver([NAMING('node'), NAMING('future'), NO_SITE], ['node'])
    expect(keptByNamedRecord(service, principalOf('node'))).toBe(false)
    expect(keptByNamedRecord(service, principalOf('future'))).toBe(true)
    expect(keptByNamedRecord(service, principalOf('price'))).toBe(false)
  })

  it('is no integration that a kept installed.json row naming no site holds, though that row keeps every one of them from running', () => {
    const service = serviceOverRows([NAMELESS_ROW])
    for (const origin of [ORIGIN, OTHER_ORIGIN]) {
      expect(service.unreadPrincipalsOf(origin)).toEqual({ principals: [], unnamed: true })
      expect(service.namedUnreadPrincipalsOf(origin)).toEqual({ principals: [], unnamed: false })
      expect(keptByNamedRecord(service, principalOf('price', origin))).toBe(false)
      expect(keptPrincipal(service, principalOf('price', origin))).toBe(true)
      expect(holdsPrincipal(service, principalOf('price', origin))).toBe(true)
    }
  })

  it('is the one a kept installed.json row that names the site holds, beside a row that names none', () => {
    const service = serviceOverRows([NAMELESS_ROW, NAMING_ROW('future')])
    expect(service.namedUnreadPrincipalsOf(ORIGIN)).toEqual({ principals: [`integration:${ORIGIN}#future`], unnamed: false })
    expect(keptByNamedRecord(service, principalOf('future'))).toBe(true)
    expect(keptByNamedRecord(service, principalOf('price'))).toBe(false)
    expect(holdsPrincipal(service, principalOf('price'))).toBe(true)
  })
})
