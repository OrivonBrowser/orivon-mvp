// The IPFS reader's hidden page, as the browser serves it from the files it ships: it answers `PROTOCOL_0_1` for the schemes `ipfs` and `ipns`, reads the node on this computer
// and the gateways its declaration names, and keeps the newest IPNS record it saw of each key in the page's own storage, which a Clear drops. It keeps nothing per site but the mounts and blocks of its run, which it drops when
// the browser retires a site's space.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { lookupSwitch } from './lookup-switch.js'
import { createIpfsRow } from './row.js'
import { storedSequences } from './sequences.js'

const PROTOCOL_CODE = 'PROTOCOL_0_1'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
// The node's row asks a name service for an IPNS record only while the person's lookup-service switch is on, which the page reads from the offer its host is lent, at each mount.
const lookup = lookupSwitch(async (path) => await fetch(path))
const row = createIpfsRow({ sequences: storedSequences(window.localStorage), lookupService: lookup.allowed })
surface.provide(PROTOCOL_CODE, {
  canonical: row.canonical,
  mount: async (...args: Parameters<typeof row.mount>) => {
    await lookup.refresh()
    return await row.mount(...args)
  },
  read: row.read
})
surface.onForget(row.forget)
