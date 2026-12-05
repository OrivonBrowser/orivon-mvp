// The IPFS node's own settings, as rows of the package's page. They were rows of Settings' Web3 section while they were the browser's own settings.
import type { Section } from '../../../renderer/pages/settings/model.js'
import { renderKeepAnnounced, renderLookup, renderRelay } from './node-settings-view.js'

export const nodeSettings: Section = {
  id: 'node-settings',
  title: 'Your IPFS node',
  intro: "These settings are kept by this package, not by the browser's own settings.",
  rows: [
    {
      id: 'node-lookup',
      label: 'Use a lookup service to find IPFS sites faster',
      help: 'Your node asks two lookup services, delegated-ipfs.dev and cid.contact, and the IPFS network at the same time, and uses whichever answers first. The services learn which sites you look up; what they find is still checked. Off, only the IPFS network is asked, which can be slower. A change applies at once.',
      keywords: ['ipfs', 'lookup', 'routing', 'delegated', 'privacy', 'dht', 'faster'],
      control: { type: 'custom', wide: false, render: renderLookup }
    },
    {
      id: 'node-relay',
      label: 'Relay for publishing your sites',
      help: 'A relay is optional. Visitors reach a site published here at this computer\'s own address once the router opens a port (Open a port for published sites); a relay you name is another way in, and the one way when the router cannot open a port. Visitors then see the relay\'s address instead of this computer\'s, and the relay sees this computer\'s address and every visitor\'s traffic, so it must not limit them. An address looks like /dns4/relay.example.org/tcp/443/p2p/12D3Koo..., ending in the relay\'s id. A change applies at once.',
      keywords: ['ipfs', 'relay', 'publish', 'announce', 'site', 'libp2p', 'circuit', 'network', 'node'],
      control: { type: 'custom', wide: false, render: renderRelay }
    },
    {
      id: 'node-keep-announced',
      label: 'Keep published sites announced',
      help: "Orivon keeps its IPFS node running while Orivon runs, and announces and renews the sites you published so they stay reachable. It costs about 180 MiB received a day for one published site, mostly the hourly refresh of the node's list of peers; each more site adds a few MiB a day. Off, nothing is announced or renewed: published sites become unreachable and their names lapse within about two days. Nothing is deleted, and turning it on again resumes. A site is reachable only while Orivon is running, and with no secret store on this computer, a name lasts only until Orivon quits. Every site published from this browser is announced under one node identity, so they can be linked to each other. A change applies at once.",
      keywords: ['ipfs', 'publish', 'announce', 'renew', 'keep', 'reachable', 'background', 'bandwidth', 'data', 'cost', 'metered', 'site', 'node', 'name', 'ipns', 'relay'],
      control: { type: 'custom', wide: false, render: renderKeepAnnounced }
    }
  ]
}
