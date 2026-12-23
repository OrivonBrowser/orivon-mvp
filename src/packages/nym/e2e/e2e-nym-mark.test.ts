// The build's own Nym package, added from the files the build carries, wears its own image where a tunnel is drawn: the address bar's tunnel list and the
// Tunnels page of Integrations.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/nym/e2e/e2e-nym-mark.test.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, it } from 'vitest'
import type { Locator } from 'playwright'
import { clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { findTunnelList, openTunnelList } from '../../../../test/support/tunnel-popup.js'
import { ICON } from '../paths.js'

const INTEGRATIONS = 'orivon://settings/integrations/type/tunnel'
const SHOTS = fileURLToPath(new URL('../../../../qa-artifacts/latest/', import.meta.url))
const IMAGE = `data:image/png;base64,${readFileSync(new URL(`../${ICON}`, import.meta.url)).toString('base64')}`

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** What `image` draws, once it has loaded. */
const drawn = async (image: Locator): Promise<{ readonly src: string | null, readonly width: number }> => {
  await image.waitFor()
  await expect.poll(async () => await image.evaluate((each) => (each as HTMLImageElement).complete)).toBe(true)
  return await image.evaluate((each) => ({ src: each.getAttribute('src'), width: (each as HTMLImageElement).naturalWidth }))
}

it('[app:nym-tunnel-wears-its-image] the carried package\'s tunnel is drawn with its own image in the tunnel list and on the Tunnels page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-nym-mark-e2e-'))
  // The build's own packet of the Nym package and no other, so it is the carried files themselves that are added.
  const listing = join(dir, 'listing.json')
  writeFileSync(listing, JSON.stringify({ only: { nym: [] } }))
  const { app, chrome } = await launchShell({ env: { ORIVON_TEST_PREINSTALLED_SITES: listing } })
  try {
    mkdirSync(SHOTS, { recursive: true })
    // The row is added after the first window shows, so the list is asked until it has it.
    await expect.poll(async () => {
      const list = findTunnelList(app)
      if (list !== undefined) await chrome.click('#tunnel-btn')
      expect(await waitFor(() => findTunnelList(app) === undefined)).toBe(true)
      return await (await openTunnelList(app, chrome, 'socks5')).locator('.tunnel-row:has(#tunnel-switch-nym) img.tunnel-logo').count()
    }, { timeout: 120_000, interval: 2_000 }).toBe(1)
    const list = findTunnelList(app)!
    const inList = await drawn(list.locator('.tunnel-row:has(#tunnel-switch-nym) img.tunnel-logo'))
    expect(inList.src).toBe(IMAGE)
    expect(inList.width).toBeGreaterThan(0)
    await list.screenshot({ path: `${SHOTS}nym-tunnel-list.png` })
    await chrome.click('#tunnel-btn')

    await clickAddressBarRetrying(chrome, INTEGRATIONS)
    expect(await waitFor(() => app.windows().some((window) => window.url() === INTEGRATIONS))).toBe(true)
    const page = app.windows().find((window) => window.url() === INTEGRATIONS)!
    const onPage = await drawn(page.locator(`img[src="${IMAGE}"]`).first())
    expect(onPage.width).toBeGreaterThan(0)
    await page.screenshot({ path: `${SHOTS}nym-tunnels-page.png`, fullPage: true })
  } finally {
    await closeElectron(app)
    rmSync(dir, { recursive: true, force: true })
  }
}, 6 * QA_TEST_TIMEOUT_MS)
