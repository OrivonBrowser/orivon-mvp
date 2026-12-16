// What a test launch answers a built packet's install check with. A packet that declares a Web3 Score provider has its files read at the provider's address before the
// browser adds it, and a test launch turns the light client off, so a `.eth` address would never answer and the packet would be refused on every start. The address is
// read from the manifests the build wrote into its packet store, so the one place that says which provider a packet names is the packet, and a packet added to the build
// is answered with no change here. The answer is the fixture seam's own: the name is mapped to a site served from a loopback gateway this launch started, and the site
// holds the provider's description and an empty bucket file for every integration bucket, so a lookup of an integration the provider judged nothing about is answered
// "no evaluation" at once, as a provider that holds nothing about it answers, instead of staying asked for ever. A launch that gives its own fixture names is left alone, except that a rig's launch holds each provider's
// name with no records (`refusedProviderNames`), so the provider is refused at once and not after the wait for a resolver that has no node.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** The packet store beside the main build, and the manifest a packet's files list at the same canonical path as any site's. */
const PACKETS = join('out', 'main', 'packets')
const MANIFEST = join('.well-known', 'orivon.json')
const SCORE_STANDARD = 'orivon-web3-score/1'
/** The hex characters of an id's hash a bucket file is named by, which the description states and the lookups read. */
const BUCKET_HEX_CHARS = 2

/**
 * @param {string} appPath Directory of the app a launch runs.
 * @returns {Promise<Array<{ host: string, folder: string, name: string }>>} Each `.eth` provider the built packets declare: the name, the folder its files are under, and the name it calls itself.
 */
export async function packetProviders (appPath) {
  const store = join(resolve(appPath), PACKETS)
  let packets
  try { packets = await readdir(store) } catch { return [] }
  const found = []
  for (const packet of packets) {
    let manifest
    try { manifest = JSON.parse(await readFile(join(store, packet, MANIFEST), 'utf8')) } catch { continue }
    for (const declaration of Array.isArray(manifest?.integrations) ? manifest.integrations : []) {
      if (declaration?.type !== 'web3-score' || typeof declaration.address !== 'string') continue
      let address
      try { address = new URL(declaration.address) } catch { continue }
      if (address.protocol !== 'https:' || !address.hostname.endsWith('.eth')) continue
      found.push({ host: address.hostname, folder: address.pathname.replace(/^\/+|\/+$/g, ''), name: typeof declaration.name === 'string' ? declaration.name : address.hostname })
    }
  }
  return found
}

/**
 * The files a provider that judged nothing serves: its description, and for every bucket an integration lookup may name a file that lists no evaluation.
 * @param {string} folder The folder of the provider's files under its name, with no slashes at either end.
 * @param {string} name The name the provider calls itself.
 * @returns {Record<string, string>} The files, by path under the provider's name.
 */
export function emptyProviderFiles (folder, name) {
  const prefix = folder === '' ? '' : `${folder}/`
  /** @type {Record<string, string>} */
  const files = { [`${prefix}provider.json`]: JSON.stringify({ standard: SCORE_STANDARD, name, bucketHexChars: BUCKET_HEX_CHARS }) }
  for (let index = 0; index < 16 ** BUCKET_HEX_CHARS; index++) {
    const bucket = index.toString(16).padStart(BUCKET_HEX_CHARS, '0')
    files[`${prefix}integration/${bucket}.json`] = JSON.stringify({ standard: SCORE_STANDARD, subject: 'integration', bucket, entries: [] })
  }
  return files
}

/**
 * @param {string | undefined} listing The path of the launch's list of pre-installed sites and packets, when it names one.
 * @returns {Promise<boolean>} Whether that list names packets and holds none of them.
 */
async function listsNoPackets (listing) {
  if (listing === undefined || listing === '') return false
  try {
    const { packets } = JSON.parse(await readFile(listing, 'utf8'))
    return Array.isArray(packets) && packets.length === 0
  } catch { return false }
}

/**
 * The fixture names a launch that names fixtures of its own (a rig's `launchPhase`) adds so that the provider a built packet declares is answered at once: each `.eth` name a packet's provider is read at
 * is held with no records, so the packet's install check is refused as soon as the name is asked, as it is before the name's resolver is added. Without it the name goes to the resolver row the
 * launch installs, which has no node in a test build and answers "unavailable" only after about twelve seconds, and a lookup of a site's score that begins inside that time waits for the try (`JOIN_WAIT_MS`)
 * past what a spec waits for the page to show it. The provider stays out of the profile, as it does for a launch that names no fixtures and has no packet to add, so the rig's own provider is the only one asked.
 * Nothing is added when the launch asks for no answers (`ORIVON_TEST_PROVIDER_ANSWERS=off`), when its list of pre-installed packets holds none, or when the build holds no such packet.
 * @param {Record<string, string | undefined>} env The environment the launch starts with; read, never changed.
 * @param {string} appPath Directory of the app a launch runs.
 * @returns {Promise<Record<string, Record<string, string>>>} The fixture entry of each provider name the launch is to answer: spread under the launch's own names, so a name a spec gives wins.
 */
export async function refusedProviderNames (env, appPath) {
  if (env['ORIVON_TEST_PROVIDER_ANSWERS'] === 'off' || await listsNoPackets(env['ORIVON_TEST_PREINSTALLED_SITES'])) return {}
  return Object.fromEntries((await packetProviders(appPath)).map(({ host }) => [host, {}]))
}

/**
 * The `host:port` of every `https.connect` pattern the built IPFS reader declares, in the order it lists them: the gateways it asks in that order, then the name services.
 * @param {string} appPath Directory of the app a launch runs.
 * @returns {Promise<string[]>} Empty when the build holds no such packet.
 */
export async function readerServers (appPath) {
  try {
    const manifest = JSON.parse(await readFile(join(resolve(appPath), PACKETS, 'ipfs', MANIFEST), 'utf8'))
    const reader = (Array.isArray(manifest?.integrations) ? manifest.integrations : []).find((/** @type {{ type?: string, schemes?: string[] }} */ each) => each?.type === 'protocol' && each.schemes?.includes('ipfs'))
    const patterns = reader?.capabilities?.net?.https?.connect
    return Array.isArray(patterns) ? patterns.filter((/** @type {unknown} */ each) => typeof each === 'string') : []
  } catch { return [] }
}

/**
 * Gives a launch that names no fixture names of its own an answer for the providers its built packets declare: serves each from a gateway on this computer and sets `ORIVON_TEST_ETH_FIXTURES`
 * in `env`. The IPFS reader (a packet) reads the site of a name through the gateways its declaration lists, so the gateway also answers over HTTPS under the first declared name, with a
 * certificate the launch trusts, and the launch maps that name to it (`ORIVON_TEST_INTEGRATION_SERVERS`); the other declared names are refused connections, as `ipfsGatewayEnv` does for a spec.
 * Does nothing when the launch already names fixtures, the build holds no such packet, or the launch's own list of
 * pre-installed packets (`ORIVON_TEST_PREINSTALLED_SITES`) holds none: no packet is added then, and naming fixtures would make the launch a test build, whose Swarm and IPFS nodes are the stand-ins it names.
 * A spec of the real nodes (the port the Swarm node holds) asks for no answers with `ORIVON_TEST_PROVIDER_ANSWERS=off` in its env, which is taken out of `env` here and never reaches the app:
 * the launch is then an ordinary build, and the packet that declares a provider is refused at its start as an ordinary build's is while nothing answers.
 * @param {Record<string, string | undefined>} env The environment the launch starts with; changed in place.
 * @param {string} appPath Directory of the app a launch runs.
 * @returns {Promise<(() => Promise<void>) | undefined>} Stops the gateway; undefined when none was started.
 */
export async function answerPacketProviders (env, appPath) {
  const off = env['ORIVON_TEST_PROVIDER_ANSWERS'] === 'off'
  delete env['ORIVON_TEST_PROVIDER_ANSWERS']
  if (off) return undefined
  if (env['ORIVON_TEST_ETH_FIXTURES'] !== undefined || await listsNoPackets(env['ORIVON_TEST_PREINSTALLED_SITES'])) return undefined
  const providers = await packetProviders(appPath)
  if (providers.length === 0) return undefined
  /** @type {Record<string, Record<string, string>>} */
  const sites = {}
  for (const { host, folder, name } of providers) {
    sites[host] = { ...sites[host], ...emptyProviderFiles(folder, name) }
  }
  const servers = await readerServers(appPath)
  const dir = mkdtempSync(join(tmpdir(), 'orivon-packet-answers-'))
  const names = servers.map((server) => server.replace(/:\d+$/, ''))
  const certFile = join(dir, 'cert.pem')
  const keyFile = join(dir, 'key.pem')
  if (names.length > 0) execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${names[0]}`, '-addext', `subjectAltName=${names.map((name) => `DNS:${name}`).join(',')}`, '-days', '2', '-keyout', keyFile, '-out', certFile], { stdio: 'pipe' })
  const { startFixtureGateway } = await import('../apps/ipfs-gateway/gateway.mjs')
  const gateway = await startFixtureGateway(sites, names.length === 0 ? {} : { named: { cert: readFileSync(certFile, 'utf8'), key: readFileSync(keyFile, 'utf8') } })
  env['ORIVON_TEST_ETH_FIXTURES'] = JSON.stringify(Object.fromEntries(Object.keys(sites).map((host) => [host, `ipfs://${gateway.roots[host]}`])))
  if (gateway.tlsPort !== undefined && env['ORIVON_TEST_INTEGRATION_SERVERS'] === undefined) {
    env['NODE_EXTRA_CA_CERTS'] = trustedWith(env['NODE_EXTRA_CA_CERTS'], certFile, join(dir, 'ca-bundle.pem'))
    env['ORIVON_TEST_INTEGRATION_SERVERS'] = JSON.stringify(Object.fromEntries(servers.map((server, at) => [server, at === 0 ? gateway.tlsPort : 1])))
  }
  return async () => { await gateway.close(); rmSync(dir, { recursive: true, force: true }) }
}

/**
 * The file the launch hands the app as the extra certificates it trusts: the gateway's alone when the launch trusts no file of its own, else a bundle of that file and the gateway's, so a spec's own
 * server stays trusted beside the gateway. The spec's file is read, never written.
 * @param {string | undefined} own The file the launch already names, if any.
 * @param {string} gateway The gateway's certificate file.
 * @param {string} bundle Where the bundle is written when the launch names a file.
 * @returns {string} The path to set.
 */
function trustedWith (own, gateway, bundle) {
  if (own === undefined || own === '') return gateway
  writeFileSync(bundle, `${readFileSync(own, 'utf8').trimEnd()}\n${readFileSync(gateway, 'utf8')}`)
  return bundle
}
