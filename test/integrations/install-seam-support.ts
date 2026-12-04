// The seam an install spec drives: the install test hook, the hosting seam, and what an install left on disk.
import { join } from 'node:path'
import { expect } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'
import { originOf } from '../../src/main/preinstalled/snapshot.js'
import { waitFor } from '../support/smoke-helpers.mjs'

export interface Outcome { readonly outcome: string, readonly ids?: readonly string[], readonly bundleHash?: string, readonly refusals?: ReadonlyArray<{ code: string, words: string }> }

export async function outcomes (app: ElectronApplication): Promise<Outcome[]> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: { outcomes: unknown[] } }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return [...hook.outcomes] as Outcome[]
  })
}

export async function startInstall (app: ElectronApplication, origin: string): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `${origin}/`)
}

export async function outcome (app: ElectronApplication, count: number): Promise<Outcome> {
  expect(await waitFor(async () => (await outcomes(app)).length === count, 90_000)).toBe(true)
  return (await outcomes(app))[count - 1]!
}

export async function seam<T> (app: ElectronApplication, method: keyof IntegrationHostSeam, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevIntegrationHosting?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevIntegrationHosting
    if (found === undefined) throw new Error('the integration hosting seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

export const bundleDirectory = (userData: string, origin: string): string => join(userData, 'integrations', 'bundles', originHash(origin))
/** The origins of the packets the build adds at a profile's first start: their rows are in a fresh profile before an install under test begins. */
export const PACKET_ORIGINS: readonly string[] = PREINSTALLED_PACKETS.map((packet) => originOf(packet))
/** The rows the installs under test added: not the browser's own, nor the rows of the packets a fresh profile holds. */
export const rowIds = (userData: string): string[] => readInstalledEntries(userData).filter((entry) => !entry.builtIn && (entry.origin === undefined || !PACKET_ORIGINS.includes(entry.origin))).map((entry) => entry.id).sort()
/** The grant records of the integrations the site at `origin` added: a fresh profile already holds the records of the rows the browser ships, which no install touches. */
export const siteGrants = (userData: string, origin: string) => readStoredGrants(userData).filter((record) => record.origin === origin)
