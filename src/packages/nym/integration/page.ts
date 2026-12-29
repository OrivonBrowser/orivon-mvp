// The hidden page of the Nym tunnel: registers the openers at once, before anything of the client is loaded, then runs one Worker for each
// isolation token (instances.ts) at the level the person chose, and tells the package's own page and the bug report about its tunnels.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { GUI_CHANGED, GUI_CHANNEL, askOf } from '../gui-channel.js'
import { MODULE_GLUE, MODULE_WASM } from '../pins.js'
import { mixOptionsFor } from '../settings.js'
import { createInstances, DEFAULT_IDLE_MS, DEFAULT_START_WAIT_MS } from './instances.js'
import type { InstancesSnapshot } from './instances.js'
import { reportFacts, viewOfSnapshot } from './facts.js'
import { createDatagramOpener, createOpener } from './opener.js'
import { pageNetwork } from './page-network.js'
import { createPrivacy } from './privacy.js'
import { scrubbed } from './scrub.js'
import { startTunnel } from './tunnel-start.js'
import type { TunnelWorker } from './tunnel-start.js'
import { WORKER_SCRIPT_PATH } from '../paths.js'

/** The most tunnels kept at once: past it a new identity is refused, never given another's tunnel. */
export const MAX_TUNNELS = 6

const host = (window as unknown as { orivonIntegration: OrivonIntegrationHost }).orivonIntegration
const channel = new BroadcastChannel(GUI_CHANNEL)

const privacy = createPrivacy({
  storage: window.localStorage,
  fetch: async (input, init) => await window.fetch(input, init),
  sleep: async (ms) => await new Promise((resolve) => { setTimeout(resolve, ms) })
})

let compiled: Promise<WebAssembly.Module> | undefined
const compile = async (): Promise<WebAssembly.Module> => await (compiled ??= window.fetch(`/${MODULE_WASM}`)
  .then(async (response) => await WebAssembly.compile(await response.arrayBuffer()))
  .catch((error: unknown) => { compiled = undefined; throw error }))

const network = pageNetwork(async (options) => {
  if (host.net === undefined) throw new Error('this page was given no network')
  return await host.net.connectSecure(options)
})

let latest: InstancesSnapshot = { connecting: 0, ready: 0, started: 0 }

const view = (): ReturnType<typeof viewOfSnapshot> => viewOfSnapshot(latest, privacy.value())

function tell (snapshot: InstancesSnapshot): void {
  latest = snapshot
  host.report(reportFacts(snapshot, privacy.value(), MAX_TUNNELS))
  if (snapshot.problem === undefined) host.condition('tunnel')
  else host.condition('tunnel', scrubbed(snapshot.problem))
  channel.postMessage({ id: GUI_CHANGED, view: view() })
}

const instances = createInstances({
  cap: MAX_TUNNELS,
  startWaitMs: DEFAULT_START_WAIT_MS,
  idleMs: DEFAULT_IDLE_MS,
  onChange: tell,
  start: async () => await startTunnel({
    newWorker: () => new Worker(WORKER_SCRIPT_PATH, { name: 'nym-tunnel' }) as unknown as TunnelWorker,
    compiled: compile,
    glue: `/${MODULE_GLUE}`,
    network,
    options: () => mixOptionsFor(privacy.value()),
    newClientId: () => crypto.randomUUID()
  })
})

// An open waits only a few seconds for this, so it comes before the client is loaded or anything is waited for.
host.provideTunnel?.(createOpener({ instances, ready: privacy.ready }), createDatagramOpener({ instances, ready: privacy.ready }))

channel.addEventListener('message', (event) => {
  const ask = askOf(event.data)
  if (ask === undefined) return
  privacy.ready().then(() => {
    // Tunnels started from now on are made at the new level; one nothing uses is closed at once, one in use when its last stream ends.
    if (ask.type === 'privacy' && privacy.choose(ask.value)) {
      instances.renewAll()
      tell(instances.snapshot())
    }
    channel.postMessage({ id: ask.id, view: view() })
  }).catch(() => {})
})

privacy.ready().then(() => { tell(instances.snapshot()) }).catch(() => {})
