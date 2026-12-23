// On a computer whose settings carry a proxy, the real IPFS node starts, and every connection it makes is asked of that proxy:
// its peers and its lookup servers by address, the DNS-over-HTTPS server by name, and none of a name the verifier serves. The
// proxy refuses all of it, so nothing real is reached, and the operating system shows the node's process holding no socket that
// leaves this computer. A proxy turned on while the node runs without one stops it, and its next start goes through the proxy.
// Skipped when the node's files were not fetched into resources/, and outside Linux, whose desktop settings a spec can keep to itself.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-local-node-system-proxy.test.ts
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { gnomeProxy, launchWithoutDesktop, startLoggingProxy, verifierNames } from './system-proxy-support.js'
import type { LoggingProxy } from './system-proxy-support.js'

const fetched = existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.js')) && existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.json'))
const CID = 'bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m'
const OTHER = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const LOOPBACK = /^(127\.|\[?::1\]?$|\[?::ffff:127\.)/

const hostOf = (address: string): string => address.slice(0, address.lastIndexOf(':')).replace(/^\[|\]$/g, '')
/** What the proxy was asked to reach by address: only a node asks that way, since a page and Orivon's own requests name a host. */
const byAddress = (proxy: LoggingProxy): string[] => proxy.connects.map(({ target }) => target).filter((target) => isIP(hostOf(target)) !== 0)

describe.skipIf(!fetched || process.platform !== 'linux')('the IPFS node on a computer that uses a proxy', () => {
  let scratch: string
  let proxy: LoggingProxy
  let app: ElectronApplication | undefined
  let chrome: Page

  async function launch (env: Record<string, string>, args: string[] = []): Promise<void> {
    const launched = await launchWithoutDesktop(async () => await launchShell({ args, env: { ORIVON_IPFS_NODE_LOG: '1', ...env } }))
    app = launched.app
    chrome = launched.chrome
  }

  const nodePid = async (): Promise<number | undefined> => await app?.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().find((entry) => entry.name === 'Orivon IPFS node' || entry.serviceName === 'Orivon IPFS node')?.pid)

  /** The sockets of the node's process that reach, or could reach, anything but this computer. */
  async function straySockets (): Promise<string[][]> {
    const pid = await nodePid()
    expect(pid, 'the node runs').toBeDefined()
    const lines = execFileSync('ss', ['-tunapH'], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(`pid=${String(pid)},`))
    return lines.map((line) => line.trim().split(/\s+/)).filter((parts) => {
      if (parts[0] === 'udp' && !LOOPBACK.test(hostOf(parts[4] ?? ''))) return true
      return parts[1] !== 'LISTEN' && !['*', '0.0.0.0', '::'].includes(hostOf(parts[5] ?? '')) && !LOOPBACK.test(hostOf(parts[5] ?? ''))
    })
  }

  /** The note of the IPFS node's card in Available networks. */
  async function cardNote (): Promise<string> {
    const popup = (): Page | undefined => app?.windows().find((w) => w.url().endsWith('/renderer/networks/index.html') && !w.isClosed())
    await chrome.locator('#networks-btn').click()
    expect(await waitFor(() => popup() !== undefined)).toBe(true)
    const text = await popup()?.locator('body').innerText() ?? ''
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

  it('[local-node-through-the-system-proxy] asks the proxy for every connection it makes, and holds no socket to anything but this computer', async () => {
    const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
    await launch(desktop.env)
    await clickAddressBarRetrying(chrome, `ipfs://${CID}/`)
    expect(await waitFor(() => byAddress(proxy).length >= 2, 120_000), `the node asked the proxy for its peers: ${JSON.stringify(proxy.seen.slice(0, 12))}`).toBe(true)
    expect(await straySockets(), 'no socket that leaves this computer').toEqual([])
    expect(await cardNote()).toContain('through your system\'s proxy')
    expect(verifierNames(proxy.seen), 'no name the verifier serves was put to the proxy').toEqual([])
  }, 240_000)

  it('[local-node-through-a-proxy-switch] asks the proxy that the command line names, which the system knows nothing of', async () => {
    const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
    desktop.off()
    const asked = byAddress(proxy).length
    // Orivon opens its own names only where that proxy is told to leave them out.
    await launch(desktop.env, [`--proxy-server=127.0.0.1:${String(proxy.port)}`, '--proxy-bypass-list=*.orivon'])
    await clickAddressBarRetrying(chrome, `ipfs://${CID}/`)
    expect(await waitFor(() => byAddress(proxy).length >= asked + 2, 120_000), 'the node asked the proxy for its peers').toBe(true)
    expect(await straySockets()).toEqual([])
  }, 240_000)

  it('[local-node-stops-when-a-proxy-appears] stops when a proxy is turned on while it runs without one, and starts again through it', async () => {
    const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
    desktop.off()
    await launch(desktop.env)
    await clickAddressBarRetrying(chrome, `ipfs://${CID}/`)
    expect(await waitFor(async () => await nodePid() !== undefined, 120_000), 'the node runs').toBe(true)
    const [first, asked] = [await nodePid(), byAddress(proxy).length]
    desktop.write(proxy.port)
    expect(await waitFor(async () => await nodePid() !== first, 30_000), 'the node that ran without the proxy is gone').toBe(true)
    expect(mainOutput(app as ElectronApplication)).toContain('the system has a proxy now')
    await clickAddressBarRetrying(chrome, `ipfs://${OTHER}/`)
    expect(await waitFor(() => byAddress(proxy).length > asked, 120_000), 'its next start asks the proxy').toBe(true)
    expect(await straySockets()).toEqual([])
  }, 300_000)
})
