// Names of Unstoppable Domains on the real chains and the real IPFS network, opt-in (ORIVON_UNSTOPPABLE_LIVE=1; CI never sets it): one name for each chain, typed with no scheme, opens from
// Orivon's own IPFS node, and one nobody holds shows "Nothing here". The Ethereum light client is on, since one of the names is only there. Needs the e2e build and the network.
//
//   ORIVON_UNSTOPPABLE_LIVE=1 ORIVON_ETH_LIGHT_CLIENT=on node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/unstoppable/e2e/e2e-unstoppable-names-live.test.ts
import { randomBytes } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { delay, findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { clickAddressBarRetrying, closeElectronApp, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'

const LIVE = process.env['ORIVON_UNSTOPPABLE_LIVE'] === '1'
/** A name with a site on each chain, the fifth on Ethereum alone; the last forwards to a web page and names no content. Some sites move on to a page of their own at once, so what is read is the tab, wherever it went. */
const HELD = ['brad.crypto', 'biocarbongrow.u', 'esprinet.sonic', 'mattjohnsonmusic.aura', 'microstorm.crypto', 'htmlguy.crypto']
const VACANT = `${randomBytes(10).toString('hex')}.crypto`
const OPENS_MS = 40_000

describe.skipIf(!LIVE)('names of Unstoppable Domains, live', () => {
  let app: ElectronApplication | undefined
  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app)
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('open on every chain, and one nobody holds shows nothing', async () => {
    app = await launchElectron({ appPath: '.', env: { ...REAL_IPFS_NODE, ORIVON_ETH_LIGHT_CLIENT: 'on' } })
    const running = app
    expect(await waitFor(() => { try { findChrome(running); return true } catch { return false } }, 30_000)).toBe(true)
    const chrome = findChrome(running)
    await waitForAddressBarStable(chrome)
    const results: string[] = []
    for (const name of [...HELD, VACANT]) {
      // A page left behind may still send the tab somewhere, which would end the next name's load.
      await clickAddressBarRetrying(chrome, 'about:blank')
      await delay(500)
      const from = performance.now()
      await clickAddressBarRetrying(chrome, name)
      const opened = async (): Promise<string> => await running.evaluate(async ({ webContents }) => {
        for (const contents of webContents.getAllWebContents()) {
          if (contents.isDestroyed() || contents.isLoading() || !/^https?:/.test(contents.getURL()) || contents.getURL().includes('.orivon.eth/')) continue
          return `${contents.getURL()} "${contents.getTitle()}" ${(await contents.executeJavaScript('document.body === null ? "" : document.body.innerText') as string).replace(/\s+/g, ' ').slice(0, 200)}`
        }
        return ''
      })
      let shown = ''
      await waitFor(async () => { shown = await opened(); return shown !== '' && (name === VACANT || !shown.trimEnd().endsWith('"')) }, OPENS_MS)
      results.push(`${name} ${String(Math.round(performance.now() - from))} ms: ${shown}`)
      if (process.env['ORIVON_LIVE_SHOTS'] !== undefined) await chrome.screenshot({ path: `${process.env['ORIVON_LIVE_SHOTS']}/${name}.png` })
    }
    console.log(results.join('\n'))
    const bad = results.slice(0, HELD.length).filter((line) => !/ ms: http/.test(line) || /Nothing here|annot check|cannot be|not supported|can't be/i.test(line))
    expect(bad, mainOutput(running).split('\n').filter((line) => /verifier/.test(line)).slice(-30).join('\n')).toEqual([])
    expect(results.at(-1)).not.toMatch(/ipfs|" [A-Z].*gallery/i)
  }, OPENS_MS * 6)
})
