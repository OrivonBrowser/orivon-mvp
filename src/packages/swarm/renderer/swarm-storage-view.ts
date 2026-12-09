// How the Swarm package page draws storage on Swarm: the node's state, the batches it holds with what they hold and how long they last, and the uploads under way.
// Everything shown is words main already wrote.
import { sizeWords } from '../../../protocols/swarm-node/storage-plan.js'
import type { BatchView, StorageView, UploadView } from '../../../main/verifier/swarm-storage.js'
import { h } from '../../../renderer/pages/shared/dom.js'
import type { SettingsState } from '../../../renderer/pages/settings/state.js'
import type { SwarmStoragePart } from './swarm-storage-part.js'

/** An upload under way is read again this often, so the page says when it has gone from sending to waiting for credit. */
const UPLOAD_RECHECK_MS = 5000

const NODE_WORDS: Readonly<Record<StorageView['node'], string>> = {
  off: 'The Swarm node is not running.',
  starting: 'The Swarm node is starting and finding peers.',
  ready: 'The Swarm node is running.',
  failed: 'The Swarm node could not start.'
}

const BATCH_CLASS: Readonly<Record<BatchView['state'], string>> = {
  none: '', waiting: 'is-waiting', usable: 'is-ok', 'nearly-full': 'is-warn', 'nearly-expired': 'is-warn', full: 'is-bad', expired: 'is-bad', rejected: 'is-bad'
}

function batchRow (batch: BatchView): HTMLElement {
  return h('li', { className: 'storage-batch' },
    h('span', { className: `storage-state ${BATCH_CLASS[batch.state]}`, textContent: batch.words }),
    h('span', { className: 'muted', textContent: `${batch.holds}. ${batch.used}. ${batch.left}.` }))
}

/** What the batches row says when the wallet an earlier version's node kept could not be carried over: its files were left where they were. */
export const EARLIER_WALLET_WORDS = 'The wallet your earlier Swarm node kept was not carried over: its files were left where they were. Anything held by that wallet is still there.'

/** What the node's section adds while a key from an earlier version is kept unprotected. */
export const PLAIN_KEY_WORDS = 'A key from an earlier version is still kept unprotected on this computer until Orivon can seal it with the system\'s secret store.'

export function renderBatches (state: SettingsState): HTMLElement {
  const part = state.part<SwarmStoragePart>('swarmStorage')
  part.shown()
  const view = part.view
  if (view === null) return h('span', { className: 'muted', textContent: 'Checking…' })
  const node = h('p', { className: 'muted storage-node', textContent: view.nodeWhy === undefined ? NODE_WORDS[view.node] : `${NODE_WORDS[view.node]} ${view.nodeWhy}` })
  const peers = typeof view.peers === 'number' ? [h('p', { className: 'muted storage-peers', id: 'storage-peers', textContent: `Peers: ${String(view.peers)}` })] : []
  const key = view.plainKeyLeft === true ? [h('p', { className: 'muted storage-key-note', id: 'storage-key-note', role: 'status', textContent: PLAIN_KEY_WORDS })] : []
  const left = part.earlierWalletLeft ? [h('p', { className: 'muted storage-earlier', textContent: EARLIER_WALLET_WORDS })] : []
  const problem = view.problem === undefined ? null : h('p', { className: 'problem', role: 'status', id: 'storage-problem', textContent: view.problem })
  // The node is the package's page: it runs when a Swarm address or a publish needs it, and nothing here can start it, so the one button reads the node again.
  const actions = h('div', { className: 'storage-actions' },
    h('button', { className: 'btn small', type: 'button', textContent: 'Check again', onclick: () => { void part.refresh() } }))
  const list = view.batches.length === 0
    ? h('p', { className: 'muted', id: 'storage-batches', textContent: view.node === 'ready' ? 'The node holds no storage.' : 'The list needs the Swarm node to be running.' })
    : h('ul', { className: 'storage-batches', id: 'storage-batches' }, ...view.batches.map(batchRow))
  return h('div', { className: 'storage-node-view' }, node, ...peers, ...key, ...left, problem, actions, list)
}

const UPLOAD_CLASS: Readonly<Record<UploadView['phase'], string>> = { sending: 'is-waiting', paused: 'is-warn', done: 'is-ok', failed: 'is-bad' }
const UPLOAD_STATE: Readonly<Record<UploadView['phase'], string>> = { sending: 'Uploading', paused: 'Waiting', done: 'Published', failed: 'Not published' }

const sizeOf = (bytes: number): string => bytes < 1024 ? `${String(bytes)} bytes` : sizeWords(bytes)

function uploadRow (upload: UploadView): HTMLElement {
  const files = `${String(upload.files)} ${upload.files === 1 ? 'file' : 'files'}, ${sizeOf(upload.bytes)}`
  return h('li', { className: 'storage-upload' },
    h('span', null,
      h('span', { className: `storage-state ${UPLOAD_CLASS[upload.phase]}`, textContent: UPLOAD_STATE[upload.phase] }),
      ' ',
      h('span', { className: 'muted storage-upload-site', textContent: upload.site ?? 'A folder' })),
    h('span', { className: 'muted', textContent: `${files}. ${upload.words}` }))
}

/** The uploads to Swarm under way and those that just ended (the row is shown only while there are some). A running one is read again until it ends. */
export function renderUploads (state: SettingsState): HTMLElement {
  const part = state.part<SwarmStoragePart>('swarmStorage')
  part.shown()
  const view = part.view
  if (view === null) return h('span', { className: 'muted', textContent: 'Checking…' })
  const uploads = view.uploads
  if (uploads.length === 0) return h('span', null)
  const list = h('ul', { className: 'storage-uploads', id: 'storage-uploads' }, ...uploads.map(uploadRow))
  if (uploads.some((upload) => upload.phase === 'sending' || upload.phase === 'paused')) {
    const timer = setInterval(() => { if (!list.isConnected) clearInterval(timer); else void part.recheck() }, UPLOAD_RECHECK_MS)
  }
  return list
}
