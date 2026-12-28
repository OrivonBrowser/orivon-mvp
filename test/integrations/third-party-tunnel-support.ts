// What the specs that look at a tunnel integration in Settings and the site-info page share: a profile that already has one installed,
// the call that makes it the active one, and the tunnel page of the tab in front.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import type { Integration } from '../../src/contracts/index.js'
import { formatOriginForDisplay } from '../../src/main/consent/grant-prompt-origin.js'
import type { ThirdPartyTunnelSeam } from '../../src/main/dev/dev-third-party-tunnel.js'
import { waitFor } from '../support/smoke-helpers.mjs'

export const TUNNEL_SITE = 'https://tunnels.long-named-site.example'
/** The site the tunnel came from as the pages write it. */
export const TUNNEL_FROM = formatOriginForDisplay(TUNNEL_SITE)
/** A name of the full 60 characters a declaration may carry, long enough to wrap in a row, a list option and a sentence. */
export const LONG_TUNNEL_NAME = 'Mixer relay that gives every tab a circuit of its own, wider'
export const TUNNEL_PRINCIPAL = integrationPrincipal(TUNNEL_SITE, 'tunnel') ?? ''

const DECLARATION = { type: 'tunnel', id: 'tunnel', name: LONG_TUNNEL_NAME, kinds: ['tcp'] } as Integration

/** The routes file of a profile whose earlier build kept the tunnel `principal` under the shared key: nothing but that record says which tunnel the key is, so a spec that names the key writes it. */
export const routesWithShared = (principal: string, more: Record<string, unknown> = {}): string => JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [], tunnels: { integration: principal }, ...more })

/** A profile with the tunnel installed and not yet active, and the whole browser's tunnel choice already saved when `chosen` says so. */
export function seedInstalledTunnel (chosen = false): (dir: string) => Promise<void> {
  return async (dir) => {
    await mkdir(join(dir, 'integrations'), { recursive: true })
    await writeFile(join(dir, 'integrations', 'installed.json'), JSON.stringify({
      version: 1,
      entries: [{
        id: `${TUNNEL_SITE}#tunnel`, principal: TUNNEL_PRINCIPAL, type: 'tunnel', key: 'browser', origin: TUNNEL_SITE, state: 'idle', order: 2,
        declarationHash: declarationHashOf(DECLARATION), declaration: DECLARATION, installedAt: 2
      }]
    }))
    await writeFile(join(dir, 'routes.json'), routesWithShared(TUNNEL_PRINCIPAL))
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 2, values: chosen ? { 'network.route.kind': 'integration' } : {} }))
  }
}

/** Makes the installed tunnel the active one, as switching its row on does, through the test build's seam. */
export async function activateTunnel (app: ElectronApplication): Promise<void> {
  const done = await app.evaluate((_electron, principal) => {
    const seam = (globalThis as unknown as { __orivonDevThirdPartyTunnel?: ThirdPartyTunnelSeam }).__orivonDevThirdPartyTunnel
    return seam === undefined ? { ok: false, reason: 'no seam' } : seam.activate(principal as never)
  }, TUNNEL_PRINCIPAL)
  if (!done.ok) throw new Error(`the tunnel could not be made active: ${JSON.stringify(done)}`)
}

/** The popover of the address bar's tunnel button, which opens on the tunnel page. */
export async function openTunnelPopup (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.click('#tunnel-btn')
  const find = (): Page | undefined => app.windows().find((window) => window.url().includes('/site-info/') && !window.isClosed())
  if (!await waitFor(() => find() !== undefined)) throw new Error('the tunnel popover did not open')
  const popup = find() as Page
  await popup.waitForSelector('#tunnel-switch-nym')
  return popup
}
