// A profile an earlier build added a carried package's packet to keeps the record it wrote then, which can lack the package's summary or its page. The next start gives such a package what the build's
// own manifest of the packet says: its card offers "Open GUI", its Info page says what it does, its page opens its own sections, and nothing else of any record in the profile's names of packages changes.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-integrations-packages-older-record.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { IPFS_SUMMARY } from '../../src/packages/ipfs/node/declaration.js'
import { SWARM_GUI_URL } from '../../src/packages/swarm/e2e/swarm-node-page.test-helpers.js'
import { SWARM_GUI, SWARM_SUMMARY } from '../../src/packages/swarm/integration/declaration.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { openDrawnPackagePage, packagePage } from '../support/package-gui-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const IPFS = 'orivon.ipfs'
const SWARM = 'orivon.swarm'

interface Kept { readonly name: string, readonly info?: { readonly summary?: string, readonly gui?: string, readonly [member: string]: unknown }, readonly [field: string]: unknown }
const fileOf = (profile: string): string => join(profile, 'integrations', 'package-names.json')
const recordsOf = (profile: string): Kept[] => {
  try {
    return (JSON.parse(readFileSync(fileOf(profile), 'utf8')) as { packages: Kept[] }).packages
  } catch {
    return []
  }
}
const recordOf = (profile: string, name: string): Kept | undefined => recordsOf(profile).find((record) => record.name === name)

/** What the Info page's "about" card says first of the package, or an empty string while it says nothing. */
const lead = async (page: Page): Promise<string> => (await page.locator('.pwo-lead').first().textContent({ timeout: 2_000 }).catch(() => null)) ?? ''

/** A first start, as a person's: the packets are added, and the profile is kept once the IPFS and Swarm packages have their records. */
async function firstStart (): Promise<string> {
  const first = await launchShell()
  const profile = profileDirOf(first.app) as string
  let kept = false
  try {
    kept = await waitFor(() => recordOf(profile, IPFS)?.info?.summary !== undefined && recordOf(profile, SWARM)?.info?.summary !== undefined, 90_000)
  } finally {
    await closeElectron(first.app, { keepProfile: kept })
  }
  expect(kept, 'the first start kept a record for the IPFS and the Swarm packages').toBe(true)
  return profile
}

it('gives a carried package the summary and the page its record lacks at the next start: the card offers Open GUI, the Info page says what it does, the page opens its sections, and no other member of any record changes', async () => {
  const profile = await firstStart()
  const whole = recordsOf(profile)
  const [ipfsKept, swarmKept] = [recordOf(profile, IPFS), recordOf(profile, SWARM)]
  expect(swarmKept?.info).toEqual({ summary: SWARM_SUMMARY, gui: SWARM_GUI })
  expect(ipfsKept?.info?.summary).toBe(IPFS_SUMMARY)

  // What an earlier build kept: no block at all for Swarm, and a block with the page and no summary for IPFS.
  const older = whole.map((record) => {
    if (record.name === SWARM) return Object.fromEntries(Object.entries(record).filter(([member]) => member !== 'info'))
    if (record.name === IPFS) return { ...record, info: Object.fromEntries(Object.entries(record.info ?? {}).filter(([member]) => member !== 'summary')) }
    return record
  })
  writeFileSync(fileOf(profile), JSON.stringify({ version: 1, packages: older }))
  expect(recordOf(profile, SWARM)?.info).toBeUndefined()
  expect(recordOf(profile, IPFS)?.info?.summary).toBeUndefined()

  const { app, chrome } = await launchShell({ reuseProfile: profile })
  try {
    // The start gave back what the build's manifest says, and the records of the profile are the ones the first start kept.
    expect(await waitFor(() => recordOf(profile, SWARM)?.info?.gui !== undefined && recordOf(profile, IPFS)?.info?.summary !== undefined, 60_000)).toBe(true)
    for (const record of whole) expect(recordOf(profile, record.name), record.name).toEqual(record)

    const shelf = await openIntegrations(app, chrome)
    await shelf.locator(`.pwo-cap[data-package="${SWARM}"]`).waitFor()
    expect(await shelf.locator(`.pwo-cap[data-package="${SWARM}"]`).getByRole('link', { name: 'Open GUI of Swarm' }).getAttribute('href')).toBe(`orivon://integrations/GUI/${SWARM}`)
    expect(await shelf.locator(`.pwo-cap[data-package="${IPFS}"]`).getByRole('link', { name: 'Open GUI of IPFS' }).getAttribute('href')).toBe(`orivon://integrations/GUI/${IPFS}`)

    const info = await openIntegrations(app, chrome, `/package/${IPFS}`)
    expect(await waitFor(async () => (await lead(info)) === IPFS_SUMMARY)).toBe(true)

    // The package page draws the package's own page, which an older record's manifest names as the build's does.
    const page = await openDrawnPackagePage(app, chrome, SWARM, SWARM_GUI_URL)
    await page.waitForSelector('#row-swarm-storage-batches')
    expect((await page.locator('h1').allTextContents()).join()).toBe('Swarm storage')
    expect(await packagePage(app)?.locator('.gui-message').count()).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 4)
