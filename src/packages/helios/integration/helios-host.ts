// The Helios package's hidden page, as the browser serves it from the files it ships: it provides the Ethereum and Gnosis Chain read codes from the light clients it runs, like any network
// node a site offers. Nothing starts at load: a client starts at the first call of a code and is given back when it has been idle for a while. Ethereum's and Gnosis Chain's clients ask the servers
// the person set on the package's page, once the carry of the earlier settings has ended; the test networks' clients ask Orivon's.
import { initSync } from 'orivon:helios-glue'
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { pinGnosisClock } from './light-client/clock.js'
import { GNOSIS_ENDPOINTS, ETHEREUM_ENDPOINTS } from './endpoints.js'
import { SIGNED_IN_VALUE, askedSince } from './asked.js'
import { answerEthRpc } from './eth-rpc.js'
import { carryGate, importOffered } from './carry.js'
import { GNOSIS_FUNCTIONS, createChainImplementation } from './chain-implementation.js'
import { createChainSource } from './chain-source.js'
import { CLIENT_CONDITION, createClientCondition } from './client-condition.js'
import { storedCheckpoints } from './checkpoints.js'
import type { NetworkServers } from './checkpoints.js'
import { ETHEREUM_CODE, GNOSIS_CODE, HOODI_CODE, SEPOLIA_CODE } from './declaration.js'
import { pageEthereumFactory } from './ethereum-build.js'
import { pageGnosisFactory } from './gnosis-build.js'
import { choiceUnder, heldAnswer, heldChains, keepHeld } from './held.js'
import { GNOSIS_SETTINGS_KEY, SETTINGS_KEY, ServersWaiting, effectiveServers, readSettings } from './servers.js'
import type { ServerChain } from './servers.js'
import { createFactsReporter } from './facts-report.js'
import type { ChainFactsNotes } from './facts-report.js'
import { routePaceOf } from './route.js'
import { logReadReporter } from './log-read-report.js'
import { createServerReporters } from './server-report.js'
import { heliosTestFrom, offerRead, offerReading, offsetClock } from './test-seam.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')

// The page's own `fetch`, taken before a light client puts its own in front of it: the requests of every client leave through it.
const routed = globalThis.fetch.bind(globalThis)
const fetch = async (url: string, init?: RequestInit): Promise<Response> => await routed(url, init)
const storage = window.localStorage
const store = storedCheckpoints(storage)
// A test build lends the page its own beacon servers and the age it takes the release's checkpoint to be; an ordinary build lends nothing, and the page then offers no reading of its checkpoint.
const test = heliosTestFrom(surface as typeof surface & { readonly testValue?: (name: string) => string | undefined })
offsetClock(test)

// What an earlier version kept as the server settings, when the browser lends it, is kept here before any client can start on the person's choice.
const carry = carryGate(importOffered({
  fetch: async (input, init) => await routed(input, init),
  storage,
  sleep: async (ms) => await new Promise<void>((resolve) => { setTimeout(resolve, ms) }),
  condition: (id, words) => { surface.condition(id, words) }
}))

// A client that fails to start is said so to the browser at once, as what is wrong now, in the client's own reason; the row reads well again when the client has synced or been given back.
const clientOf = createClientCondition((words) => {
  if (words === undefined) surface.condition(CLIENT_CONDITION)
  else surface.condition(CLIENT_CONDITION, words, { standing: true })
})

/** The chains the browser holds the choice of, asked of the host and kept for the package's page, which reaches nothing and reads it from the storage. */
const holdNow = async (): Promise<ReadonlySet<ServerChain>> => {
  const answer = await heldAnswer(async (path) => await routed(path))
  // Only an answer that was read changes what is kept: a guess would delete the person's servers for good.
  if (answer !== undefined) keepHeld(storage, answer)
  return heldChains(answer)
}
void holdNow()

/**
 * The servers a client of `chain` started now asks: the person's choice, which waits for a carry that has not ended. A choice the browser holds (a private window held to Nym) is Orivon's whatever
 * the storage says, so a key the person typed elsewhere is never sent from such a window.
 */
const serversOf = (chain: ServerChain, defaults: NetworkServers) => async () => {
  if (await carry.settled() === 'held') throw new ServersWaiting('the carry of your earlier servers did not finish: restart Orivon to try again')
  const held = await holdNow()
  return effectiveServers(choiceUnder(held, chain, readSettings(storage, chain)), defaults)
}

// Each light client tells its package which servers it started on and how its attempts at an execution server ended, for the bug report, under its own chain's name.
const serverNotes = createServerReporters({ ownFetch: async (url, init) => await routed(url, init) })
// And how it stands, why it failed, its checkpoint, the clock and each of Orivon's servers, so a report can say why a name does not open.
const factsOf = (chain: ServerChain, reading: () => ReturnType<ReturnType<typeof createChainSource>['checkpointReading']>): ChainFactsNotes => createFactsReporter({ chain, reading, ownFetch: async (url, init) => await routed(url, init) })
const ethereumFacts = factsOf('ethereum', () => ethereum.checkpointReading())
const gnosisFacts = factsOf('gnosis', () => gnosis.checkpointReading())
// Asked as each client starts: the person's setting for nodes moves the page's own host to a tunnel and back.
const route = async () => await routePaceOf(async (path) => await routed(path))
// Ethereum's WebAssembly is a file of this package, compiled when a first client of any of its three networks starts.
const ethereumBuild = pageEthereumFactory(routed, initSync)
const ethereum = createChainSource({ network: 'mainnet', route, factory: ethereumBuild('mainnet'), fetch, store, asked: askedSince(async (path) => await routed(path)), signedIn: askedSince(async (path) => await routed(path), SIGNED_IN_VALUE), onState: clientOf('mainnet'), ...(test === undefined ? {} : { test }), servers: serversOf('ethereum', { ...ETHEREUM_ENDPOINTS, ...test?.lightClient }), notes: serverNotes.ethereum, facts: ethereumFacts })
// Gnosis Chain's client is Orivon's own build of Helios, served beside this page; a test build may set the instant it reads as the time, so answers recorded from the chain are replayed.
const gnosisClock = test?.gnosisClockMs
if (gnosisClock !== undefined) pinGnosisClock(gnosisClock)
// The age a checkpoint may be is measured against the same instant, so a checkpoint recorded at it is a recent one.
const gnosis = createChainSource({ network: 'gnosis', route, fetch, store, signedIn: askedSince(async (path) => await routed(path), SIGNED_IN_VALUE), onState: clientOf('gnosis'), factory: pageGnosisFactory(routed), servers: serversOf('gnosis', GNOSIS_ENDPOINTS), notes: serverNotes.gnosis, facts: gnosisFacts, ...(gnosisClock === undefined ? {} : { now: () => gnosisClock }) })
// The package's own page saves the person's choice in the storage this page shares: the next read starts a client on the new servers.
offerReading(window, test, ethereum.checkpointReading)
offerRead(window, test, async ({ method, params }) => await answerEthRpc({ kind: 'eth-rpc', method, params, network: 'gnosis' }, gnosis))
// Back online: neither a fetch of a checkpoint nor a client that failed to start waits out what was left while there was no network.
window.addEventListener('online', () => { ethereum.hurry(); gnosis.hurry() })
window.addEventListener('storage', (event) => {
  if (event.key === SETTINGS_KEY || event.key === null) ethereum.release()
  if (event.key === GNOSIS_SETTINGS_KEY || event.key === null) gnosis.release()
})

// How each read of logs ended is told to the browser's side of the package, for the bug report; no test network's is.
const noteLogRead = logReadReporter(async (url, init) => await routed(url, init))
surface.provide(ETHEREUM_CODE, createChainImplementation({ host: surface, source: ethereum, noteLogRead }))
surface.provide(GNOSIS_CODE, createChainImplementation({ host: surface, network: 'gnosis', source: gnosis, noteLogRead }))
surface.provide(SEPOLIA_CODE, createChainImplementation({ host: surface, network: 'sepolia', source: createChainSource({ network: 'sepolia', route, factory: ethereumBuild('sepolia'), fetch, store, onState: clientOf('sepolia') }) }))
surface.provide(HOODI_CODE, createChainImplementation({ host: surface, network: 'hoodi', source: createChainSource({ network: 'hoodi', route, factory: ethereumBuild('hoodi'), fetch, store, onState: clientOf('hoodi') }) }))
