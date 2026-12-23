// On a computer whose settings carry a proxy the real IPFS node runs, and every connection it makes is asked of that proxy: its peers and its servers by address, the DNS-over-HTTPS server by
// name, and none of a name the verifier serves. The proxy refuses all of it, so nothing real is reached, and the operating system shows the browser's process, which opens the node's sockets, holding
// none that leaves this computer. A proxy turned on while the node runs without one ends what it had open, and the same node goes on through the proxy, answering on its port throughout; the
// load that was under way is made again and ends in a page, never in Chromium's own error.
// Skipped when the node's files were not fetched into resources/, and outside Linux, whose desktop settings a spec can keep to itself.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-local-node-system-proxy.test.ts
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { CID, NODE_API_PORT, leaving, listensOn, socketsOf } from '../../../../test/web3/local-node-route-support.js'
import type { Socket } from '../../../../test/web3/local-node-route-support.js'
import { gnomeProxy, launchWithoutDesktop, startLoggingProxy, verifierNames } from '../../../../test/web3/system-proxy-support.js'
import type { LoggingProxy } from '../../../../test/web3/system-proxy-support.js'

const fetched = existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.js')) && existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.json'))

const hostOf = (address: string): string => address.slice(0, address.lastIndexOf(':')).replace(/^\[|\]$/g, '')
/** What the proxy was asked to reach by address: only an integration's connection asks that way, since a page and the browser's own requests name a host. */
const byAddress = (proxy: LoggingProxy): string[] => proxy.connects.map(({ target }) => target).filter((target) => isIP(hostOf(target)) !== 0)

describe.skipIf(!fetched || process.platform !== 'linux')('the IPFS node on a computer that uses a proxy', () => {
  let scratch: string
  let proxy: LoggingProxy
  let app: ElectronApplication | undefined
  let chrome: Page

  async function launch (env: Record<string, string>, args: string[] = []): Promise<void> {
    const launched = await launchWithoutDesktop(async () => await launchShell({ args, env: { ...REAL_IPFS_NODE, ...env } }))
    app = launched.app
    chrome = launched.chrome
  }

  /** The sockets of the browser's process, which opens the node's. */
  const held = (): Socket[] => socketsOf(app?.process().pid as number)

  /** The words of the Available networks popup, once they hold `wanted`: its rows are drawn after its heading. Without them in time, the words it has. */
  async function cardWords (wanted: string): Promise<string> {
    const popup = (): Page | undefined => app?.windows().find((w) => w.url().endsWith('/renderer/networks/index.html') && !w.isClosed())
    await chrome.locator('#networks-btn').click()
    expect(await waitFor(() => popup() !== undefined)).toBe(true)
    let text = ''
    await waitFor(async () => { text = await popup()?.locator('body').innerText() ?? ''; return text.includes(wanted) })
    await chrome.locator('#networks-btn').click()
    return text
  }

  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), 'orivon-node-system-proxy-'))
    proxy = await startLoggingProxy()
  })

  afterEach(async () => {
    await app?.close().catch(() => {})
    app = undefined
  })

  afterAll(async () => {
    await proxy?.close()
    rmSync(scratch, { recursive: true, force: true })
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('[local-node-through-the-system-proxy] asks the proxy for every connection it makes, and has no socket opened to anything but this computer', async () => {
    const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
    await launch(desktop.env)
    await clickAddressBarRetrying(chrome, `ipfs://${CID}/`)
    expect(await waitFor(() => byAddress(proxy).length >= 2, 120_000), `the node asked the proxy for its peers: ${JSON.stringify(proxy.seen.slice(0, 12))}`).toBe(true)
    expect(listensOn(held(), NODE_API_PORT), 'the node\'s page holds its API port behind a proxy').toBe(true)
    expect(leaving(held()), 'no socket that leaves this computer').toEqual([])
    expect(await cardWords('through your system\'s proxy')).toContain('through your system\'s proxy')
    expect(mainOutput(app as ElectronApplication)).toContain('leaves through the system\'s proxy')
    expect(verifierNames(proxy.seen), 'no name the verifier serves was put to the proxy').toEqual([])
  }, 240_000)

  it('[local-node-through-a-proxy-switch] asks the proxy that the command line names, which the computer\'s settings know nothing of', async () => {
    const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
    desktop.off()
    const asked = byAddress(proxy).length
    await launch(desktop.env, [`--proxy-server=127.0.0.1:${String(proxy.port)}`])
    await clickAddressBarRetrying(chrome, `ipfs://${CID}/`)
    expect(await waitFor(() => byAddress(proxy).length >= asked + 2, 120_000), 'the node asked the proxy for its peers').toBe(true)
    expect(leaving(held())).toEqual([])
  }, 240_000)

  it('[local-node-follows-a-proxy-that-appears] has every connection it opened without a proxy end when one is turned on, and goes on through it', async () => {
    const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
    desktop.off()
    await launch(desktop.env)
    await clickAddressBarRetrying(chrome, `ipfs://${CID}/`)
    expect(await waitFor(() => leaving(held()).length > 0, 120_000), 'the node dials its peers itself').toBe(true)
    const asked = byAddress(proxy).length
    desktop.write(proxy.port)
    expect(await waitFor(() => leaving(held()).length === 0, 30_000), 'nothing it opened without the proxy is left').toBe(true)
    expect(await waitFor(() => byAddress(proxy).length > asked, 120_000), 'its next connections ask the proxy').toBe(true)
    expect(leaving(held())).toEqual([])
    expect(listensOn(held(), NODE_API_PORT), 'the node\'s page kept its API port').toBe(true)
    expect(await fetch(`http://127.0.0.1:${String(NODE_API_PORT)}/`, { signal: AbortSignal.timeout(30_000) }).then(({ status }) => status, (error: unknown) => String(error)), 'and the node still answers on it').toBeTypeOf('number')
    const shown = (): string[] => app?.windows().map((window) => window.url()) ?? []
    expect(await waitFor(() => shown().some((url) => url.includes(`${CID}.ipfs.orivon`)) && !shown().some((url) => url.startsWith('chrome-error:')), 90_000), `the load the proxy cut ends in a page: ${JSON.stringify(shown())}`).toBe(true)
  }, 300_000)
})
