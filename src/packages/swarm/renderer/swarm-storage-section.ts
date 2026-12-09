import type { Section } from '../../../renderer/pages/settings/model.js'
import type { SwarmOwnNodePart } from './swarm-own-node-part.js'
import { renderOwnNode } from './swarm-own-node-view.js'
import type { SwarmStoragePart } from './swarm-storage-part.js'
import { renderBatches, renderUploads } from './swarm-storage-view.js'

const hidden = (state: Parameters<NonNullable<Section['rows'][number]['visible']>>[0]): boolean => state.part<SwarmStoragePart>('swarmStorage').isPrivate || state.part<SwarmOwnNodePart>('swarmOwnNode').isPrivate
const publishing = (state: Parameters<NonNullable<Section['rows'][number]['visible']>>[0]): boolean => (state.part<SwarmStoragePart>('swarmStorage').view?.uploads.length ?? 0) > 0

export const swarmStorage: Section = {
  id: 'swarm-storage',
  title: 'Swarm storage',
  intro: 'A site published to Swarm is kept on storage that someone paid for. This browser\'s own Swarm node buys none: it holds only what was bought on it before, and a site can be published through a Swarm node of your own instead.',
  rows: [
    {
      id: 'swarm-storage-private',
      label: 'Not in a private window',
      help: 'The node belongs to this computer, not to a private window. Open this page in an ordinary window to see its storage.',
      keywords: ['swarm', 'private'],
      control: { type: 'info', text: () => '' },
      visible: hidden
    },
    {
      id: 'swarm-storage-batches',
      label: 'Your storage',
      help: 'The node\'s state and what it holds: how much a batch can take, how full it is and how long it lasts. Space is counted by the fullest part of a batch, so one holds less than its size says before it is full.',
      keywords: ['swarm', 'storage', 'batch', 'postage', 'stamp', 'capacity', 'days', 'expired', 'full', 'node', 'running', 'start', 'wallet', 'key', 'unprotected', 'secret'],
      control: { type: 'custom', wide: true, render: renderBatches },
      visible: (state) => !hidden(state)
    },
    {
      id: 'swarm-storage-publishing',
      label: 'Publishing to Swarm',
      help: 'The sites being uploaded now and those that just finished. A big upload can go on for minutes: it is shown as waiting when the node has used the credit its peers give and waits for it to come back, and it is not given up before 15 minutes.',
      keywords: ['swarm', 'upload', 'publish', 'progress', 'stalled', 'waiting', 'site'],
      control: { type: 'custom', wide: true, render: renderUploads },
      visible: (state) => !hidden(state) && publishing(state)
    },
    {
      id: 'swarm-own-node',
      label: 'Publish through a node of your own',
      help: 'If you run a Swarm node (Bee) yourself, name its address here and choose it: a site published from this browser is then uploaded through your node and paid for with the storage you bought on it, and not through the browser\'s own node. The browser still holds every feed key and signs every feed update. Buying and topping up storage is done on your node. A node on this computer or your home network is asked directly, never through a tunnel; any other address goes by your route. The browser asks the node whether it is a Swarm node before it keeps the address.',
      keywords: ['swarm', 'bee', 'node', 'own', 'my', 'publish', 'upload', 'address', 'token', 'api', 'restricted', 'stamp', 'batch', 'feed'],
      control: { type: 'custom', wide: true, render: renderOwnNode },
      visible: (state) => !hidden(state)
    },
    {
      id: 'swarm-storage-uploads',
      label: 'How much can be uploaded',
      help: 'The node pays the peers it sends to with the free credit they give it, and has no chequebook of its own to pay with beyond it. A site of a few megabytes is within that. A very large upload (tens of megabytes at once and more) may stall until the credit comes back.',
      keywords: ['swarm', 'upload', 'chequebook', 'swap', 'stall', 'size', 'limit'],
      control: { type: 'info', text: () => '' },
      visible: (state) => !hidden(state)
    }
  ]
}
