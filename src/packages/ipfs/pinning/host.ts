// The hidden page of the pinning client: it answers PINNING_0_1 over the connection the person set up, which it keeps sealed with its own secret and in its own storage, and reaches the service by its own
// network (https at any server on port 443, and one address on this computer or a home network that the browser asked the person for).
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { askUntilAnswered, OFFER_WAITING } from '../../../integrations/offer-wait.js'
import { takeCarried } from './carried.js'
import { PINNING_CODE } from './declaration.js'
import { heldTo } from './held-fetch.js'
import { createPinningConnection } from './pinning-connection.js'
import type { CipherStore } from './pinning-connection.js'
import { createPinningService } from './pinning-service.js'
import { reportAround, reportingSetup } from './pinning-report.js'
import { createPinningSetup } from './pinning-setup.js'
import { createPinningProvided } from './provided.js'
import { createTcpFetch } from './tcp-fetch.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')

/** Where the sealed record is kept between starts. */
const STORAGE_KEY = 'pinning-connection'
const store: CipherStore = {
  get: () => localStorage.getItem(STORAGE_KEY),
  set: (value) => { localStorage.setItem(STORAGE_KEY, value) },
  clear: () => { localStorage.removeItem(STORAGE_KEY) }
}

const net = surface.net
const senders = { https: async (url: string, init?: RequestInit) => await fetch(url, init), http: net === undefined ? undefined : createTcpFetch(async (options) => await net.connect(options)) }
const fetchFor = (url: string): ReturnType<typeof heldTo> => heldTo(url, senders)
const connection = createPinningConnection({ secrets: surface.secrets, store })
const acts = createPinningService({ connection, fetchFor, now: Date.now })
// Whether a service is set, and how each connect or forget ended, are told to the browser's side of the package for the bug report.
const setup = reportingSetup(createPinningSetup({ connection, fetchFor }), async (url, init) => await fetch(url, init))

surface.provide(PINNING_CODE, createPinningProvided({ acts, setup, refusal: surface.refusal }))

// What an earlier version kept in the browser's vault, if the packet's listing carries it: taken in once, the browser then lets go of it. The wait ends when the browser has answered.
const carried = askUntilAnswered({
  ask: async () => await takeCarried({ fetch: async (input, init) => await fetch(input, init), secrets: surface.secrets, connection }).then((outcome) => outcome === 'waiting' ? OFFER_WAITING : outcome),
  sleep: async (ms) => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) },
  waiting: () => undefined
}).catch(() => undefined)
// Whether a service is set is said at the start and again once the carry has ended, since a connection taken in from the vault changes it.
void reportAround(setup, carried)
