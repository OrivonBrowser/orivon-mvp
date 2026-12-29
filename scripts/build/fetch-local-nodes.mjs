/**
 * Fetches the files of every local node, of the Nym tunnel and of the light clients: each pin file (a manifest) names the files that go into
 * `resources/<name>/`, a folder named `<something>-node`, `<something>-tunnel` or `<something>-client` that git ignores. The pin file is
 * `resources/<name>/<name>.json`, or `src/packages/<package>/<name>.json` for a build a package carries (any package may carry one: the file is
 * named like the folder it fills, and the package's own folder holds it). A node is a WebAssembly component transpiled by jco, and the tunnel and
 * the light clients are wasm-bindgen modules; each is published as one IPFS directory, and each file is checked against its pinned size and sha256 before it is kept.
 *
 * `postinstall`, `npm run dev` and `npm start` call it without `--required`: a failed download prints one
 * line and the browser starts, the node then stays off with that reason. Every `package:*` script passes
 * `--required`, so a release cannot ship with a download that failed. A manifest with no CID yet is not a
 * failed download: a package is built without the node, with a warning, and the node is off in it.
 *
 * `ORIVON_<NAME>_DIR` (`ORIVON_SWARM_NODE_DIR` for `swarm-node`, `ORIVON_NYM_TUNNEL_DIR` for `nym-tunnel`, `ORIVON_GNOSIS_LIGHT_CLIENT_DIR` for `gnosis-light-client`) names a
 * local directory to copy from instead of the network (a build not yet published); every file is still checked.
 *
 * A gateway that no request reaches by its name (a network whose DNS sends the name elsewhere) is asked again at
 * the IPv4 address the shell's DNS-over-HTTPS endpoints give it, with its certificate still checked for its name.
 *
 * A request is dropped when no byte arrives for `STALL_MS`, so a dead gateway costs seconds and a slow one that keeps sending is
 * never cut off. The first file no gateway gives ends that node's fetch for this run, with one line saying how to provide the
 * files by hand; when nothing of it was fetched, a stamp in the node's folder holds back the next fetches of the same CID for
 * `RETRY_AFTER_MS`, so a launch is not held by a build nobody serves. `--retry` (and every `--required` run) asks regardless.
 *
 * Plain Node and `fetch`, so it runs on Windows and macOS as it does on Linux (Rule 8).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { get as httpsGet } from 'node:https'
import { isIPv4 } from 'node:net'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isInvokedDirectly } from '../lib/cli.mjs'
import { fetchExitCode, holdsPinned, isPinned, isRequired, keepPinned } from './pinned.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const RESOURCES_DIR = join(here, '..', '..', 'resources')
const PACKAGES_DIR = join(here, '..', '..', 'src', 'packages')
export const NODE_FOLDER = /^[a-z0-9][a-z0-9-]*-(node|tunnel|client)$/
const ENDPOINTS_FILE = join(here, '..', '..', 'src', 'main', 'verifier', 'endpoints.ts')
const GATEWAYS_FILE = join(here, '..', '..', 'src', 'packages', 'ipfs', 'integration', 'declaration.ts')
/** How long a request may go without a byte, before its answer and between the pieces of its body. */
const STALL_MS = 20_000
/** How long a node whose first fetch failed is left alone. */
const RETRY_AFTER_MS = 6 * 60 * 60 * 1000
/** The stamp a failed first fetch leaves in the node's folder, which git ignores. */
const STAMP_FILE = '.fetch-failed.json'
const DOH_TIMEOUT_MS = 10_000
const A_RECORD = 1
const MAX_REDIRECTS = 5
const PLACEHOLDER = /^PLACEHOLDER/

/** The environment variable naming a local directory to copy a node's files from: the same name the app reads (src/protocols/local-node/protocol.ts). */
export function dirVariable(name) {
  return `ORIVON_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_DIR`
}

/** What `fetchLocalNode` reports while the manifest has no CID. */
export function notPublished(name) {
  return `the ${name} is not published yet (its manifest has no CID); set ${dirVariable(name)} to a directory holding the build`
}

const isNotPublished = (failure) => failure.includes('is not published yet (its manifest has no CID)')

/** The IPFS gateways the package asks for a file, read from the one place they are listed: the package's declaration. */
export function gatewaysFrom(declarationSource) {
  const list = /export const GATEWAYS\b[^=]*=\s*\[([^\]]*)\]/.exec(declarationSource)?.[1]
  const gateways = [...(list ?? '').matchAll(/'(https:\/\/[^']+)'/g)].map((match) => match[1])
  if (gateways.length === 0) throw new Error('no gateways found in src/packages/ipfs/integration/declaration.ts')
  return gateways
}

/** The DNS-over-HTTPS endpoints the shell asks, read from the one place they are listed. */
export function dohEndpointsFrom(endpointsSource) {
  const list = /dnsOverHttps:\s*\[([^\]]*)\]/.exec(endpointsSource)?.[1]
  const endpoints = [...(list ?? '').matchAll(/'(https:\/\/[^']+)'/g)].map((match) => match[1])
  if (endpoints.length === 0) throw new Error('no DNS-over-HTTPS endpoints found in src/main/verifier/endpoints.ts')
  return endpoints
}

/** An error's message, with the system's reason when `fetch` hides it behind a generic one ("fetch failed (UND_ERR_CONNECT_TIMEOUT)"). */
function messageOf(error) {
  if (!(error instanceof Error)) return String(error)
  const reason = error.cause instanceof Error ? (error.cause.code ?? error.cause.message) : undefined
  return reason === undefined ? error.message : `${error.message} (${reason})`
}

/**
 * Fetches each missing or altered file. Resolves to the failures, one line each; an empty list means every
 * file is in place.
 *
 * @param {object} [options]
 * @param {string} [options.directory] The node's folder under resources, for a test to point elsewhere.
 * @param {string} [options.name] The node's name, which is its manifest's file name; the folder's name by default.
 * @param {string} [options.manifest] The path of the node's pin file, when a package carries it: `<directory>/<name>.json` by default.
 * @param {string} [options.local] A directory to copy from instead of the network.
 * @param {readonly string[]} [options.gateways] Asked in order, for `/ipfs/<cid>/<file>`.
 * @param {readonly string[]} [options.dohEndpoints] Asked in order for a gateway's address when no request reaches it by name.
 * @param {(url: string, init?: object) => Promise<{ ok: boolean, status: number, arrayBuffer: () => Promise<ArrayBuffer | SharedArrayBuffer> }>} [options.fetchImpl] The download and the DNS-over-HTTPS query, for a test to replace.
 * @param {(url: string, address: string, init: { signal: AbortSignal, touch: () => void }) => Promise<{ ok: boolean, status: number, arrayBuffer: () => Promise<ArrayBuffer | SharedArrayBuffer> }>} [options.addressFetch] The download from a given address, for a test to replace.
 * @param {boolean} [options.retry] Ask the gateways even though a recent fetch of this CID failed.
 * @param {number} [options.stallMs] How long a request may go without a byte, for a test to shorten.
 * @param {() => number} [options.now] The clock, in milliseconds, for a test to replace.
 * @returns {Promise<string[]>}
 */
export async function fetchLocalNode({ directory, name = basename(directory), manifest: manifestPath = join(directory, `${name}.json`), local = process.env[dirVariable(name)], gateways, dohEndpoints, fetchImpl = fetch, addressFetch = fetchFromAddress, retry = false, stallMs = STALL_MS, now = Date.now }) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const failures = []
  const missing = []
  for (const entry of manifest.files) if (!(await holdsPinned(join(directory, entry.name), entry))) missing.push(entry)
  if (missing.length === 0) {
    await rm(stampPath(directory), { force: true })
    return failures
  }
  const local_ = local !== undefined && local !== ''
  if (!local_ && PLACEHOLDER.test(manifest.cid)) return [notPublished(name)]
  if (!local_ && !retry) {
    const held = await heldBack(directory, name, manifest.cid, now())
    if (held !== null) return [held]
  }
  const asked = [...(gateways ?? gatewaysFrom(readFileSync(GATEWAYS_FILE, 'utf8')))]
  const addresses = new Map()
  const addressOf = (host) => {
    if (!addresses.has(host)) addresses.set(host, dohAddress(host, dohEndpoints ?? dohEndpointsFrom(readFileSync(ENDPOINTS_FILE, 'utf8')), fetchImpl))
    return addresses.get(host)
  }
  await mkdir(directory, { recursive: true })
  let fetched = 0
  for (const entry of missing) {
    const read = () => (local_ ? readFile(join(local, entry.name)) : download(entry, manifest.cid, asked, { fetchImpl, addressFetch, addressOf, stallMs }))
    try {
      await keepPinned(join(directory, entry.name), entry, read, 'it does not match its pinned size and sha256')
      fetched += 1
    } catch (error) {
      if (local_) {
        failures.push(`could not get ${entry.name}: ${messageOf(error)}`)
        continue
      }
      // The first file no gateway gives ends the node's fetch: the others would wait as long, one by one.
      const stamped = fetched === 0
      if (stamped) await writeStamp(directory, manifest.cid, now())
      failures.push(gaveUp(name, manifest.cid, entry.name, messageOf(error), stamped))
      break
    }
  }
  if (failures.length === 0) await rm(stampPath(directory), { force: true })
  return failures
}

const stampPath = (directory) => join(directory, STAMP_FILE)

/** `ms` as the largest whole unit a person reads at a glance. */
const span = (ms) => (ms < 2 * 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : `${Math.round(ms / 3_600_000)} h`)

/** The line for a node whose files no gateway gave: what failed, and how to provide the files by hand. */
function gaveUp(name, cid, file, why, stamped) {
  const later = stamped ? ` Not asked again for ${span(RETRY_AFTER_MS)}; node scripts/build/fetch-local-nodes.mjs --retry asks now.` : ''
  return `could not get ${file} of build ${cid} (${why}); its other files were not tried and the node stays off. To provide the build by hand, set ${dirVariable(name)} to a folder holding its files.${later}`
}

/** Notes that a fetch of `cid` gave up now, so the next launches do not wait for it again. */
async function writeStamp(directory, cid, at) {
  try {
    await writeFile(stampPath(directory), JSON.stringify({ cid, at }))
  } catch {
    // A folder that cannot be written only means the next launch asks again.
  }
}

/** The line for a node whose fetch of this CID gave up recently, or null when it is to be asked again: no stamp, another CID, or old enough. */
async function heldBack(directory, name, cid, at) {
  let stamp
  try {
    stamp = JSON.parse(await readFile(stampPath(directory), 'utf8'))
  } catch {
    return null
  }
  const age = at - stamp?.at
  if (stamp?.cid !== cid || !Number.isFinite(age) || age < 0 || age >= RETRY_AFTER_MS) return null
  return `skipped, as its files could not be fetched ${span(age)} ago (build ${cid}); asked again in ${span(RETRY_AFTER_MS - age)}, or now with: node scripts/build/fetch-local-nodes.mjs --retry. To provide the build by hand, set ${dirVariable(name)} to a folder holding its files.`
}

/** An abort signal that fires when `touch()` has not been called for `stallMs`; `stop()` ends the wait. */
function stallGuard(stallMs) {
  const controller = new AbortController()
  let timer
  const touch = () => {
    clearTimeout(timer)
    timer = setTimeout(() => controller.abort(new Error(`no data for ${stallMs / 1000} s`)), stallMs)
  }
  touch()
  return { signal: controller.signal, touch, stop: () => clearTimeout(timer) }
}

/** What went wrong with a request `guard` watched: the stall that cut it off, else the error itself. */
const whyFailed = (guard, error) => (guard.signal.aborted ? messageOf(guard.signal.reason) : messageOf(error))

/** Moves the gateway that answered to the front of `gateways`, so the node's next files do not wait on the ones that did not. */
function askFirst(gateways, gateway) {
  gateways.splice(gateways.indexOf(gateway), 1)
  gateways.unshift(gateway)
}

/**
 * The first gateway whose answer is the pinned file: by name, then by DNS-over-HTTPS address for each gateway that gave no HTTP
 * answer; `gateways` is reordered to put the one that answered first. A gateway that stalled is not asked again by address: it is
 * down, not misdirected, and asking again would double the wait.
 */
async function download(entry, cid, gateways, { fetchImpl, addressFetch, addressOf, stallMs }) {
  const problems = []
  const unreached = []
  for (const gateway of gateways) {
    const guard = stallGuard(stallMs)
    let response
    try {
      response = await fetchImpl(`${gateway}/ipfs/${cid}/${entry.name}`, { redirect: 'follow', signal: guard.signal })
    } catch (error) {
      guard.stop()
      if (!guard.signal.aborted) unreached.push(gateway)
      problems.push(`${gateway}: ${whyFailed(guard, error)}`)
      continue
    }
    try {
      const bytes = await pinnedBytes(entry, response, guard.touch)
      askFirst(gateways, gateway)
      return bytes
    } catch (error) {
      problems.push(`${gateway}: ${whyFailed(guard, error)}`)
    } finally {
      guard.stop()
    }
  }
  for (const gateway of unreached) {
    let guard
    try {
      const address = await addressOf(new URL(gateway).hostname)
      guard = stallGuard(stallMs)
      const bytes = await pinnedBytes(entry, await addressFetch(`${gateway}/ipfs/${cid}/${entry.name}`, address, { signal: guard.signal, touch: guard.touch }), guard.touch)
      askFirst(gateways, gateway)
      return bytes
    } catch (error) {
      problems.push(`${gateway} by DNS-over-HTTPS: ${guard === undefined ? messageOf(error) : whyFailed(guard, error)}`)
    } finally {
      guard?.stop()
    }
  }
  throw new Error(problems.join('; '))
}

/** The response's body, a piece at a time so `touch` can say it is still arriving; a response with no stream is read whole. */
async function bodyOf(response, touch) {
  const reader = response.body?.getReader?.()
  if (reader === undefined) return Buffer.from(await response.arrayBuffer())
  const chunks = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks)
    chunks.push(value)
    touch()
  }
}

/** The response's bytes, when they are the pinned file. */
async function pinnedBytes(entry, response, touch) {
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {})
    throw new Error(`HTTP ${response.status}`)
  }
  touch()
  const bytes = await bodyOf(response, touch)
  if (!isPinned(bytes, entry)) throw new Error('not the pinned file')
  return bytes
}

/** The first IPv4 address the first DNS-over-HTTPS endpoint to answer gives `host`. */
async function dohAddress(host, endpoints, fetchImpl) {
  const problems = []
  for (const endpoint of endpoints) {
    const url = new URL(endpoint)
    try {
      url.searchParams.set('name', host)
      url.searchParams.set('type', 'A')
      const response = await fetchImpl(url.toString(), { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(DOH_TIMEOUT_MS) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const body = JSON.parse(Buffer.from(await response.arrayBuffer()).toString('utf8'))
      if (body.Status !== 0) throw new Error(`DNS status ${body.Status}`)
      const address = (Array.isArray(body.Answer) ? body.Answer : []).find((answer) => answer.type === A_RECORD && typeof answer.data === 'string' && isIPv4(answer.data))?.data
      if (address === undefined) throw new Error('no A record')
      return address
    } catch (error) {
      problems.push(`${url.host}: ${messageOf(error)}`)
    }
  }
  throw new Error(`no address for ${host} (${problems.join('; ')})`)
}

/** A GET of `url` that connects to `address` and still checks the certificate for the URL's host; follows a redirect only on that host. */
function fetchFromAddress(url, address, { signal, touch }, redirects = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    const lookup = (_host, options, callback) => (options.all ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4))
    const request = httpsGet(url, { lookup, signal }, (response) => {
      touch()
      const status = response.statusCode ?? 0
      const location = response.headers.location
      if (status >= 300 && status < 400 && location !== undefined) {
        response.resume()
        const next = new URL(location, url)
        if (next.host !== new URL(url).host || redirects === 0) {
          reject(new Error(`HTTP ${status} to ${next.host}`))
          return
        }
        fetchFromAddress(next.toString(), address, { signal, touch }, redirects - 1).then(resolve, reject)
        return
      }
      const chunks = []
      response.on('data', (chunk) => {
        chunks.push(chunk)
        touch()
      })
      response.on('error', reject)
      response.on('end', () => {
        const bytes = Buffer.concat(chunks)
        resolve({ ok: status >= 200 && status < 300, status, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) })
      })
    })
    request.on('error', reject)
  })
}

/** The pin files the packages carry: `<package>/<name>.json` in `packages`, for each `name` the node-folder rule accepts. */
function packagePins(packages) {
  if (!existsSync(packages)) return []
  return readdirSync(packages, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => readdirSync(join(packages, entry.name), { withFileTypes: true })
      .filter((file) => file.isFile() && file.name.endsWith('.json') && NODE_FOLDER.test(file.name.slice(0, -'.json'.length)))
      .map((file) => ({ name: file.name.slice(0, -'.json'.length), manifest: join(packages, entry.name, file.name) })))
}

/**
 * Every local node, tunnel and client this checkout has a pin file for: the name, which is the folder of `resources` its files go into, and the pin file's path. A folder of `resources` that
 * holds its own `<name>/<name>.json`, and each pin file a package carries. A name pinned twice is an error: two pin files would fill one folder.
 */
export function localNodes(resources = RESOURCES_DIR, packages = PACKAGES_DIR) {
  const inResources = readdirSync(resources, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && NODE_FOLDER.test(entry.name) && existsSync(join(resources, entry.name, `${entry.name}.json`)))
    .map((entry) => ({ name: entry.name, manifest: join(resources, entry.name, `${entry.name}.json`) }))
  const nodes = [...inResources, ...packagePins(packages)].sort((a, b) => a.name.localeCompare(b.name))
  const twice = nodes.find((node, at) => at > 0 && nodes[at - 1].name === node.name)
  if (twice !== undefined) throw new Error(`${twice.name} is pinned twice: ${nodes.filter((node) => node.name === twice.name).map((node) => node.manifest).join(' and ')}`)
  return nodes
}

/** The names of the local nodes, tunnels and clients this checkout has a pin file for. */
export function localNodeNames(resources = RESOURCES_DIR, packages = PACKAGES_DIR) {
  return localNodes(resources, packages).map((node) => node.name)
}

/**
 * Fetches every local node's files, the nodes side by side. Resolves to the failures, one line each, each starting with the node's name.
 *
 * @param {object} [options]
 * @param {string} [options.resources] The resources folder, for a test to point elsewhere.
 * @param {string} [options.packages] The packages folder, whose packages' pin files are read too, for a test to point elsewhere.
 * @param {string} [options.local] A directory to copy every node's files from instead of the network (each node's own variable when absent).
 * @param {readonly string[]} [options.gateways] Asked in order, for `/ipfs/<cid>/<file>`.
 * @param {readonly string[]} [options.dohEndpoints] Asked in order for a gateway's address when no request reaches it by name.
 * @param {(url: string, init?: object) => Promise<{ ok: boolean, status: number, arrayBuffer: () => Promise<ArrayBuffer | SharedArrayBuffer> }>} [options.fetchImpl] The download and the DNS-over-HTTPS query, for a test to replace.
 * @param {boolean} [options.retry] Ask the gateways even for a node whose recent fetch of the same CID failed.
 * @param {number} [options.stallMs] How long a request may go without a byte, for a test to shorten.
 * @param {() => number} [options.now] The clock, in milliseconds, for a test to replace.
 * @returns {Promise<string[]>}
 */
export async function fetchLocalNodes({ resources = RESOURCES_DIR, packages = PACKAGES_DIR, ...options } = {}) {
  const perNode = await Promise.all(localNodes(resources, packages).map(async ({ name, manifest }) => (await fetchLocalNode({ ...options, directory: join(resources, name), name, manifest })).map((failure) => `${name}: ${failure}`)))
  return perNode.flat()
}

/** Fails a required fetch for any failure but a node not being published yet, which builds a package without it. */
export function exitCodeFor(failures, required) {
  return fetchExitCode(failures.filter((failure) => !isNotPublished(failure)), required)
}

if (isInvokedDirectly(import.meta.url)) {
  const required = isRequired()
  const failures = await fetchLocalNodes({ retry: required || process.argv.includes('--retry') })
  for (const failure of failures) console.error(`[fetch-local-nodes] ${failure}`)
  if (failures.length > 0) console.error('[fetch-local-nodes] a node stays off until its files are in place; ask again now with: node scripts/build/fetch-local-nodes.mjs --retry')
  if (required) for (const failure of failures.filter(isNotPublished)) console.error(`[fetch-local-nodes] WARNING: this package is built without a node (${failure.split(':')[0]}), which is off in it`)
  process.exit(exitCodeFor(failures, required))
}
