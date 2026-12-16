// What the app-update specs share: the fixture gateway and the Web3 Score provider they run against, a
// launch that keeps one profile across phases while the name moves, and the reads that tell which build a
// tab is running. A name moves between phases by relaunching the kept profile with another
// `ORIVON_TEST_ETH_FIXTURES`, since the verifier reads its fixture names once.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { closeElectron, launchElectron, profileDirOf } from '../support/launch-electron.mjs'
import { refusedProviderNames } from '../support/packet-answers.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { shellWindowCount, shownOnIpfs, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { prepareWindow } from '../support/qa-visual.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway, tunnelGatewayNames } from '../support/ipfs-gateway-names.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'

export const PROVIDER_NAME = 'E2E update provider'

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>

export interface Rig {
  readonly gateway: Gateway
  /** The provider's base address, as Settings holds it. */
  readonly providerAddress: string
  readonly dnslinks: Record<string, string>
  /** Closes whatever phase is still running, then the servers. */
  close: () => Promise<void>
}

/**
 * The identifier the rig's gateway gives each of `sites`, known before the rig exists: the same files make the same identifier, so a fixture resolver's table can name a page the rig serves
 * later. A spec that has such a table reads this and leaves the gateway to the rig.
 */
export async function rigRootsOf<K extends string> (sites: Record<K, Record<string, string | Uint8Array> | string>): Promise<Record<K, string>> {
  const probe = await startFixtureGateway(sites, {})
  try {
    return Object.fromEntries((Object.keys(sites) as K[]).map((site) => [site, probe.roots[site]!])) as Record<K, string>
  } finally {
    await probe.close()
  }
}

/** What a tunnel's fixture maps so a read of the rig's content the tunnel carries reaches the rig (a SOCKS5 fixture's `names`): the server each read is addressed to, and where the fixture sends it. */
export const tunnelNamesOf = (rig: Rig): ReturnType<typeof tunnelGatewayNames> => tunnelGatewayNames(rig.gateway)

/** What a fixture name resolver answers for a name that opens the page the rig serves at `root`: the owner's default record, which names that content. */
export const pageAnswer = (root: string): { ownerDefault: { type: string, value: string } } => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${root}` } })

/** How many block reads the rig's content store has answered, whoever made them. */
export const blockReadsOf = (rig: Rig): number => rig.gateway.requests.filter((request) => request.endsWith('?format=raw')).length

/** The address the content of `site` has of its own, which no name stands for: where the rig's content store holds it. */
export const ownAddressOf = (rig: Rig, site: string): string => `ipfs://${rig.gateway.roots[site]!}`

/**
 * What a launch's `env` adds so the shell reads the content stores of `rigs`, the first asked first: the rig a phase is launched on is read through its own `launchPhase`, so a spec that tells a tunnelled read from a direct one
 * names a second rig here, whose request log stays empty when no read skipped the tunnel.
 */
export const rigsEnv = (...rigs: readonly Rig[]): Record<string, string> => ipfsGatewayEnv(...rigs.map((rig) => rig.gateway))

/** The fixture names (`ORIVON_TEST_ETH_FIXTURES`) of a launch whose names lead to sites of different rigs: name -> the rig and the site in it. */
export const rigNames = (table: Record<string, readonly [Rig, string]>): string => JSON.stringify(Object.fromEntries(Object.entries(table).map(([name, [rig, site]]) => [name, ownAddressOf(rig, site)])))

/**
 * The launch environment of a shell started apart from `launchPhase` (an inspector on its main process, nothing driving its pages): `names` (name -> site of the rig) as the names the verifier answers, the rig's content store as
 * the one the shell reads, and the rig's DNS answers.
 */
export const rigLaunchEnv = (rig: Rig, names: Record<string, string>): Record<string, string> =>
  ({ ORIVON_TEST_ETH_FIXTURES: rigNames(Object.fromEntries(Object.entries(names).map(([name, site]) => [name, [rig, site] as const]))), ...rigsEnv(rig), ORIVON_TEST_DOH: `${rig.gateway.url}/dns-query` })

/** What a spec seeds into a new profile to choose its own Web3 Score provider (none when `address` is undefined), with `more` settings beside it. */
export function providerSeed (address: string | undefined, more: Record<string, unknown> = {}): (dir: string) => Promise<void> {
  return async (dir) => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { ...(address === undefined ? {} : { 'web3.scoreProvider': address }), ...more } }))
  }
}

/** Whether `socks` was asked for a read of the rig's content: a request addressed to a server `tunnelNamesOf` maps. */
export const askedForRigContent = (socks: { readonly requests: ReadonlyArray<{ readonly destination: string, readonly port: number }> }, rig: Rig): boolean => {
  const mapped = tunnelNamesOf(rig)
  return socks.requests.some((request) => `${request.destination}:${String(request.port)}` in mapped)
}

/** Every phase launched against a rig and still running: a spec that fails mid-phase never reaches its own close, and a phase left running fails the next spec's survivor check. */
const launched = new WeakMap<Rig, ElectronApplication[]>()

const bucketOf = (id: string): string => createHash('sha256').update(id, 'utf8').digest('hex').slice(0, 2)

function evaluation (id: string, level: number, names: readonly string[]): Record<string, unknown> {
  return { id, name: 'Update fixture', evaluated: '2026-10-05', trustlessity: { level, privacy: level === 4 }, ...(names.length === 0 ? {} : { names }) }
}

async function listen (server: Server): Promise<number> {
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

/**
 * The sites a spec builds (a string is a site that is one file), a gateway serving them, and a provider that judges `judged` (site name -> level)
 * at the CID each root has. A static server, as a built provider is. `listed` (site name -> names) is what a
 * site's evaluation lists: a site with no entry lists none, so only its manifest's `domain` binds it. `tls` serves the gateway over HTTPS with that certificate,
 * for a spec whose gateway the host reaches by a name. `paced` makes the content store slow: each block answer waits `blockDelayMs`, or every answer shares a link of `linkBytesPerSecond`.
 */
export async function startRig (sites: Record<string, Record<string, string | Uint8Array> | string>, judged: Record<string, number>, listed: Record<string, readonly string[]> = {}, tls?: { cert: string, key: string }, paced: { blockDelayMs?: number, linkBytesPerSecond?: number } = {}): Promise<Rig> {
  const dnslinks: Record<string, string> = {}
  const gateway = await startNamedGateway(sites, { dnslinks, ...(tls === undefined ? {} : { tls }), ...paced })
  const byBucket = new Map<string, Array<Record<string, unknown>>>()
  for (const [site, level] of Object.entries(judged)) {
    const id = `cid:${gateway.roots[site]!}`
    byBucket.set(bucketOf(id), [...(byBucket.get(bucketOf(id)) ?? []), evaluation(id, level, listed[site] ?? [])])
  }
  const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })]])
  for (const [bucket, entries] of byBucket) files.set(`/score/website/${bucket}.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'website', bucket, entries }))
  const server = createServer((req, res) => {
    const body = files.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  const port = await listen(server)
  const rig: Rig = {
    gateway,
    providerAddress: `http://127.0.0.1:${String(port)}/score`,
    dnslinks,
    close: async () => {
      // Newest first: an older phase's cleanup may remove the profile a newer one still runs on.
      for (const app of [...(launched.get(rig) ?? [])].reverse()) await closeElectron(app)
      await gateway.close()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
  launched.set(rig, [])
  return rig
}

export interface PhaseOptions {
  /** Name -> where it points: a site of the rig, `dnslink://<domain>`, `ar://<transaction id>`, `eth://<pointer>` or the address of a web server (`https://`, `http://`); or the name's records, each key (`contenthash`, `content.ipfs`, `content.http`) with the same. */
  readonly names: Record<string, string | Record<string, string>>
  /** Name -> the account that controls it (a 0x address), which the verifier answers an owner read with as proven. A name without one is controlled by a fixed account. */
  readonly owners?: Record<string, string>
  /** The profile a former phase kept; absent for the first launch. */
  readonly reuse?: string
  readonly env?: Record<string, string>
  /** Launch arguments after the hermetic resolver, such as `--orivon-private`. */
  readonly args?: readonly string[]
  /** Writes more into the new profile before the shell starts: an installed integration, a kept file. */
  readonly seed?: (dir: string) => void | Promise<void>
  /** The colour scheme the shell runs in; a launch with none follows the system. */
  readonly scheme?: 'light' | 'dark'
  /** Whether the launch has the service-worker watcher (`resumeWorkers` of `launchElectron`); off unless given. A spec whose site has a service worker that answers its pages asks for it. */
  readonly resumeWorkers?: boolean
  /**
   * How long the verifier host's start is held, in milliseconds. The launch then returns at once, before the host listens and without starting it, so a spec can type an
   * address in the first moments after the launch; a launch with none returns once the host listens.
   */
  readonly startDelayMs?: number
}

/** The account that controls the fixture names of a spec whose site installs integrations: the install proves who publishes the site by it, so its rows are not stopped as an unproven publisher's are. */
export const SITE_PUBLISHER = `0x${'a1'.repeat(20)}`

/** `owners` for `launchPhase` that give each of `names` the account `SITE_PUBLISHER`. */
export const ownedByPublisher = (...names: readonly string[]): Record<string, string> => Object.fromEntries(names.map((name) => [name, SITE_PUBLISHER]))

/** The address the bar shows for `url` once a page the rig serves has loaded: the rig's content store is read as IPFS, so a name shows under `ipfs://`. */
export const shownOnRig = (url: string): string => shownOnIpfs(url)

/** What a pin's `type` holds for a site the rig serves (and its `via` is `content`): `launchPhase` points each of its names at `ipfs://<root>`, so the record names the content identifier itself. */
export const RIG_READ_KIND = 'ipfs'

/** One run of the shell on the rig, with the verifier host listening. */
export async function launchPhase (rig: Rig, { names, owners = {}, reuse, env = {}, args = [], seed, scheme, resumeWorkers, startDelayMs }: PhaseOptions): Promise<ElectronApplication> {
  const pointerTo = (target: string): string => ['dnslink://', 'ar://', 'eth://', 'bzz://', 'http://', 'https://'].some((scheme) => target.startsWith(scheme)) ? target : ownAddressOf(rig, target)
  const ownedBy = (name: string, records: string | Record<string, string>): string | Record<string, string> => {
    const owner = owners[name]
    return owner === undefined ? records : { ...(typeof records === 'string' ? { contenthash: records } : records), owner }
  }
  const fixtures = {
    // The name each built packet reads its Web3 Score provider at is held with no records, so the check of that provider is refused at once (`refusedProviderNames` says why); a name the spec gives is its own.
    ...await refusedProviderNames(env, '.'),
    ...Object.fromEntries(Object.entries(names).map(([name, to]) => [name, ownedBy(name, typeof to === 'string' ? pointerTo(to) : Object.fromEntries(Object.entries(to).map(([key, target]) => [key, pointerTo(target)])))]))
  }
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER, ...args],
    ...(reuse === undefined ? {} : { reuseProfile: reuse }),
    ...(scheme === undefined ? {} : { scheme }),
    ...(resumeWorkers === undefined ? {} : { resumeWorkers }),
    seedProfile: async (dir: string) => {
      if (reuse !== undefined) return
      await providerSeed(rig.providerAddress)(dir)
      await seed?.(dir)
    },
    env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify(fixtures), ...rigsEnv(rig), ORIVON_TEST_DOH: `${rig.gateway.url}/dns-query`, ...(startDelayMs === undefined ? {} : { ORIVON_TEST_VERIFIER_START_DELAY_MS: String(startDelayMs) }), ...env }
  })
  const running = launched.get(rig)
  running?.push(app)
  app.once('close', () => { running?.splice(running.indexOf(app), 1) })
  if (startDelayMs === undefined) {
    const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
    if (!listening) throw new Error('the verifier host never reported listening')
  }
  await waitFor(async () => await shellWindowCount(app) === 2)
  await waitForAddressBarStable(findChrome(app))
  // A launch that names a scheme is a visual state: its window is brought to the capture size before a spec opens a popover (launchShell says why).
  if (scheme !== undefined) await prepareWindow(app)
  return app
}

export const profileOf = (app: ElectronApplication): string => {
  const dir = profileDirOf(app)
  if (dir === undefined) throw new Error('the launch has no profile directory')
  return dir
}

/** What the pin of `origin` records (its content as the file holds it, and `cid`, the value of its `cid` form), or undefined while there is none. */
export function pinOf (app: ElectronApplication, origin: string): { content?: { identity: string, cid: string, type: string, via: string, record?: string, pointersVerified: boolean }, version: string } | undefined {
  const file = join(profileOf(app), 'apps', originHash(origin), 'pin.json')
  if (!existsSync(file)) return undefined
  const raw = JSON.parse(readFileSync(file, 'utf8')) as { content?: { identity: string, type: string, via: string, record?: string, pointersVerified: boolean }, version: string }
  const { content, ...rest } = raw
  return content === undefined ? rest : { ...rest, content: { ...content, cid: content.identity.replace(/^cid:/, '') } }
}

/** When the last update check of `origin` finished (its record's `checkedAt`), or undefined while none is saved. */
export function checkedAtOf (app: ElectronApplication, origin: string): number | undefined {
  const file = join(profileOf(app), 'apps', originHash(origin), 'update-check.json')
  if (!existsSync(file)) return undefined
  const { checkedAt } = JSON.parse(readFileSync(file, 'utf8')) as { checkedAt?: unknown }
  return typeof checkedAt === 'number' ? checkedAt : undefined
}

export function quietOf (app: ElectronApplication, origin: string): unknown {
  const file = join(profileOf(app), 'apps', originHash(origin), 'update-offer.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
}

/** The build every live tab at `url` reports on its page, newest first; a tab that has not run its script, or that does not answer within 3 s (a page mid-navigation never does), reports null. */
export async function buildsAt (app: ElectronApplication, url: string): Promise<Array<string | null>> {
  return await app.evaluate(async ({ webContents }, address) => {
    const tabs = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)
    return await Promise.all(tabs.map(async (contents) => await Promise.race([contents.executeJavaScript('document.body?.dataset?.ran ?? null').catch(() => null), new Promise<null>((resolve) => { setTimeout(resolve, 3_000, null) })]) as string | null))
  }, url)
}

/** Marks the document every live tab at `url` shows, so a later read can tell a page that was loaded again from one that stayed. */
export async function markDocuments (app: ElectronApplication, url: string): Promise<number> {
  return await app.evaluate(async ({ webContents }, address) => {
    const tabs = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address)
    await Promise.all(tabs.map(async (contents) => await contents.executeJavaScript('window.__documentBeforeUpdate = true')))
    return tabs.length
  }, url)
}

/** For every live tab at `url`: true while it still shows the document `markDocuments` marked, false for a new one, null when it did not answer within 3 s. */
export async function marksAt (app: ElectronApplication, url: string): Promise<Array<boolean | null>> {
  return await app.evaluate(async ({ webContents }, address) => {
    const tabs = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address)
    return await Promise.all(tabs.map(async (contents) => await Promise.race([contents.executeJavaScript('window.__documentBeforeUpdate === true').catch(() => null), new Promise<null>((resolve) => { setTimeout(resolve, 3_000, null) })]) as boolean | null))
  }, url)
}

/** True once a tab at `url` has finished loading and runs as an app tab: the page holds `orivon` and the Node globals only an app tab gets. A first visit's page is an ordinary website until it is allowed, so `orivon` alone does not say the reload has ended. */
export async function runsAsApp (app: ElectronApplication, url: string): Promise<boolean> {
  return await app.evaluate(async ({ webContents }, address) => {
    const tab = webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && contents.getURL() === address)
    if (tab === undefined || tab.isLoading()) return false
    // A frame that is reloading may never answer, so the question is bounded and asked again by the caller.
    return await Promise.race([tab.executeJavaScript('typeof window.orivon === "object" && typeof process !== "undefined"').catch(() => false), new Promise<boolean>((resolve) => { setTimeout(resolve, 3_000, false) })]) as boolean
  }, url)
}

/** Opens `url` in a new tab, the way the shell's own new-tab command does. */
export async function openTab (app: ElectronApplication, url: string): Promise<void> {
  await findChrome(app).evaluate((address: string) => { (window as unknown as { orivonShell: { newTab: (u: string) => void } }).orivonShell.newTab(address) }, url)
}

/** True when `predicate` holds within `ms`, re-asked on a short beat. */
export async function eventually (predicate: () => Promise<boolean> | boolean, ms = 20_000): Promise<boolean> {
  return await waitFor(predicate, ms)
}

/** How many reads the rig's content store has had for the first block of `path` in `site`: the reads of one file, whatever the way each came. */
export function readsOfFile (rig: Rig, site: string, path: string): number {
  return rig.gateway.requests.filter((request) => request.startsWith(`/ipfs/${rig.gateway.blockOf(site, path)}`)).length
}

/** How many reads the rig's content store has had for exactly the block `block`, by the identifier the store knows it by. */
export function readsOfBlock (rig: Rig, block: string): number {
  return rig.gateway.requests.filter((request) => request.split('?')[0] === `/ipfs/${block}`).length
}

/** Makes the rig's content store answer the next `times` reads of `path` in `site` with `status` (zero lifts it): a file that cannot be read for a while. */
export function failReadsOfFile (rig: Rig, site: string, path: string, status: number, times: number): void {
  rig.gateway.failNext(site, path, status, times)
}
