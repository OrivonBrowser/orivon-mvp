// The IPFS reader's hidden page, as the browser serves it from the files it ships: it answers `PROTOCOL_0_1` for the schemes `ipfs`, `ipns` and `ipfskept`, reads the node on this computer
// and the gateways its declaration names, and keeps the newest IPNS record and sequence it saw of each key in the page's own storage, which a Clear drops. It keeps nothing per site but the mounts and blocks of its run, which it drops when
// the browser retires a site's space.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { lookupSwitch } from './lookup-switch.js'
import { NODE_ENDPOINT } from './declaration.js'
import { createIpfsRow } from './row.js'
import { createPageClock } from '../../../protocols/local-node/clock-lead.js'
import { storedRecords } from './kept-records.js'
import { storedSequences } from './sequences.js'
import { ipfsTestFrom } from './test-seam.js'

const PROTOCOL_CODE = 'PROTOCOL_0_1'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
// The node's row asks a name service for an IPNS record only while the person's lookup-service switch is on, which the page reads from the offer its host is lent, at each mount.
const lookup = lookupSwitch(async (path) => await fetch(path))
// How far this computer's clock is off, read at each mount: an IPNS record's end is judged by it.
const clock = createPageClock(async (path) => await fetch(path))
const test = ipfsTestFrom(surface as typeof surface & { readonly testValue?: (name: string) => string | undefined })
const row = createIpfsRow({ sequences: storedSequences(window.localStorage), keptRecords: { keeper: storedRecords(window.localStorage), offline: () => !navigator.onLine }, lookupService: lookup.allowed, now: clock.now, ...(test?.retryWaitMs !== undefined && { nodeRetryWaitMs: test.retryWaitMs }) })
surface.provide(PROTOCOL_CODE, {
  canonical: row.canonical,
  mount: async (...args: Parameters<typeof row.mount>) => {
    await Promise.all([lookup.refresh(), clock.refresh()])
    return await row.mount(...args)
  },
  read: row.read
})
surface.onForget(row.forget)
// The node's page starts the node at its first connection, so asking once brings the node up with this page. A closed port refuses at once.
void fetch(`${NODE_ENDPOINT}/health`).catch(() => {})
