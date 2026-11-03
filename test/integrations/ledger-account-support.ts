// What the specs of the Ledger Account fixture (test/apps/integrations/ledger-account/) share: the files of the site that offers it, a launch that
// installs it, and the sheet that carries its panel.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { askConfirm, waitConfirm } from '../support/confirm-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { PANEL_SPEC, launchPanelSite, pageAt, windowViews } from './panel-support.js'
import type { PanelRun } from './panel-support.js'

const FIXTURE = fileURLToPath(new URL('../apps/integrations/ledger-account/', import.meta.url))
export const LEDGER_SITE = 'ledgersite.eth'
export const LEDGER_ORIGIN = `https://${LEDGER_SITE}`
export const LEDGER_PANEL_URL = `${LEDGER_ORIGIN}/panel.html`
export const LEDGER_PRINCIPAL = integrationPrincipal(LEDGER_ORIGIN, 'ledger') ?? ''

/** The bundle a site serves: the manifest at its well-known path and every file of `site/` at the root. */
export function ledgerSiteFiles (): Record<string, string> {
  const site = join(FIXTURE, 'site')
  return {
    ...Object.fromEntries(readdirSync(site).map((name) => [name, readFileSync(join(site, name), 'utf8')])),
    '.well-known/orivon.json': readFileSync(join(FIXTURE, 'orivon.json'), 'utf8')
  }
}

/** Launches the shell on the site, installs the Account and leaves its host stopped. */
export async function launchLedgerSite (options: { readonly scheme?: 'light' | 'dark' } = {}): Promise<PanelRun> {
  return await launchPanelSite({ ...options, site: { name: LEDGER_SITE, files: ledgerSiteFiles(), appId: 'app.orivon.integrations.ledger' }, ids: ['ledger'] })
}

/** A high-risk confirmation whose body is the Ledger Account's panel, and the panel in it once the sheet has laid it. */
export async function openLedgerSheet (app: ElectronApplication): Promise<{ readonly sheet: Page, readonly panel: Page, readonly n: number }> {
  const n = await askConfirm(app, { ...PANEL_SPEC, body: { kind: 'integration', origin: LEDGER_ORIGIN, path: '/panel.html' } })
  const sheet = await waitConfirm(app, false)
  expect(await waitFor(async () => (await windowViews(app, LEDGER_PANEL_URL)).panel?.visible === true, 30_000)).toBe(true)
  const panel = pageAt(app, LEDGER_PANEL_URL) as Page
  await panel.waitForLoadState('load')
  return { sheet, panel, n }
}
