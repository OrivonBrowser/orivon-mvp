// What a spec needs to start with a domain already found for a proxy, and to read what the browser holds of it: the file the profile keeps, written before the launch
// as `seedProfile` writes the settings, and the test build's seam (`src/main/dev/dev-found-domains.ts`), which records, switches and forgets a domain and reads the
// name router's table. A spec of discovery proves a domain is found by opening a name through a proxy; a spec of anything that comes after proves it with these.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import type { FoundCarrier, FoundDomain, FoundState } from '../../src/protocols/found-domains.js'
import type { NamePath, NameRouterSnapshot } from '../../src/protocols/name-router.js'

const FILE = 'found-domains.json'

export interface SeededFound {
  readonly domain: string
  readonly carrier: FoundCarrier
  readonly state?: FoundState
}

/** Writes the record a profile starts with, for a `seedProfile`: each domain found at the same early moment, on unless it says otherwise. */
export function seedFoundDomains (userDataDir: string, records: readonly SeededFound[]): void {
  mkdirSync(userDataDir, { recursive: true })
  writeFileSync(join(userDataDir, FILE), JSON.stringify({ version: 1, found: records.map((record): FoundDomain => ({ domain: record.domain, carrier: record.carrier, foundAt: 1, state: record.state ?? 'on' })) }))
}

/** The domains the profile's file holds now. */
export function foundDomainsOnDisk (userDataDir: string): string[] {
  return (JSON.parse(readFileSync(join(userDataDir, FILE), 'utf8')) as { found: Array<{ domain: string }> }).found.map((record) => record.domain)
}

/** The seam's answers are plain data, so they cross from the main process as they are. */
export interface FoundTable {
  readonly snapshot: NameRouterSnapshot
  readonly paths: Readonly<Record<string, NamePath>>
}

/** Whether the test build's seam exists yet: it does once the subsystems have started. */
export async function foundDomainsSeamReady (app: ElectronApplication): Promise<boolean> {
  return await app.evaluate(() => globalThis.__orivonDevFoundDomains !== undefined)
}

/** The record the browser holds now. */
export async function foundDomainsList (app: ElectronApplication): Promise<FoundDomain[]> {
  return await app.evaluate(() => (globalThis.__orivonDevFoundDomains?.list() ?? []).map((record) => ({ ...record }))) as FoundDomain[]
}

/** The name router's sets now, and the path it gives each of `hosts`. */
export async function foundTable (app: ElectronApplication, ...hosts: string[]): Promise<FoundTable> {
  return await app.evaluate((_, asked) => globalThis.__orivonDevFoundDomains?.table(...asked), hosts) as FoundTable
}

/** Records a domain as found for a carrier, as discovery will; the answer says why a domain was refused. */
export async function recordFoundDomain (app: ElectronApplication, domain: string, carrier: FoundCarrier): Promise<{ ok: boolean, reason?: string }> {
  return await app.evaluate((_, asked) => globalThis.__orivonDevFoundDomains?.record(asked.domain, asked.carrier), { domain, carrier }) as { ok: boolean, reason?: string }
}

/** Switches a found domain on or off, as its switch in Name resolution will. */
export async function setFoundDomainState (app: ElectronApplication, domain: string, state: FoundState): Promise<boolean> {
  return await app.evaluate((_, asked) => globalThis.__orivonDevFoundDomains?.setState(asked.domain, asked.state) === true, { domain, state })
}
