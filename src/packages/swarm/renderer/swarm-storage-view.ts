// How the Swarm package page draws storage on Swarm: the node's wallet and what it holds, the choice of a size and a duration with its price and the Buy button,
// the minute after a purchase, and the batches with what they hold and how long they last. Everything shown is words main already wrote.
import { DURATIONS, SIZES, effectiveBytes, sizeWords } from '../../../protocols/swarm-node/storage-plan.js'
import type { BatchView, StorageView, UploadView } from '../../../main/verifier/swarm-storage.js'
import { h } from '../../../renderer/pages/shared/dom.js'
import type { SettingsState } from '../../../renderer/pages/settings/state.js'
import type { SwarmStoragePart } from './swarm-storage-part.js'

const COPIED_MS = 2000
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

/** What the wallet holds, in a line: the balances main read, or why it has none. */
function balanceWords (view: StorageView): string {
  switch (view.wallet.state) {
    case 'read': return `${view.wallet.xdai ?? ''} for fees, and ${view.wallet.xbzz ?? ''} for storage`
    case 'reading': return 'Reading the balance from Gnosis Chain…'
    case 'unreadable': return 'The balance cannot be read yet: it needs Gnosis Chain, whose light client may still be starting.'
    case 'unknown': return 'The balance has not been read.'
  }
}

function copyButton (address: string): HTMLButtonElement {
  const copy = h('button', { className: 'btn small', type: 'button', textContent: 'Copy address' })
  copy.addEventListener('click', () => {
    void navigator.clipboard.writeText(address).then(() => 'Copied', () => 'Could not copy').then((text) => {
      copy.textContent = text
      setTimeout(() => { copy.textContent = 'Copy address' }, COPIED_MS)
    })
  })
  return copy
}

/** What the wallet section says when the wallet an earlier version's node kept could not be carried over: it was left where it was, and this one is new. */
export const EARLIER_WALLET_WORDS = "The wallet your earlier Swarm node kept was not carried over: its files were left where they were, and this is a new wallet. Anything held by the earlier one is still there, out of this wallet's reach."

export function renderWallet (state: SettingsState): HTMLElement {
  const part = state.part<SwarmStoragePart>('swarmStorage')
  part.shown()
  const view = part.view
  if (view === null) return h('span', { className: 'muted', textContent: 'Checking…' })
  const node = h('p', { className: 'muted storage-node', textContent: view.nodeWhy === undefined ? NODE_WORDS[view.node] : `${NODE_WORDS[view.node]} ${view.nodeWhy}` })
  const left = part.earlierWalletLeft ? [h('p', { className: 'muted storage-earlier', textContent: EARLIER_WALLET_WORDS })] : []
  if (view.address === undefined) {
    return h('div', { className: 'storage-wallet' },
      h('p', { className: 'muted', textContent: 'The node makes its wallet the first time it starts, which happens when a Swarm address is opened. It has none yet.' }),
      node,
      ...left,
      h('button', { className: 'btn small', type: 'button', textContent: 'Start the node', disabled: view.node === 'starting', onclick: () => { void part.start() } }))
  }
  return h('div', { className: 'storage-wallet' },
    h('div', { className: 'storage-address' }, h('code', { className: 'wallet-address', textContent: view.address }), copyButton(view.address)),
    h('p', { className: 'storage-balance', textContent: balanceWords(view) }),
    node,
    ...left,
    h('button', { className: 'btn small', type: 'button', textContent: 'Check the balance', disabled: view.wallet.state === 'reading', onclick: () => { void part.refresh() } }))
}

const sizeLabel = (id: string): string => {
  const choice = SIZES.find((size) => size.id === id)
  return choice === undefined ? id : `${choice.label}, holds about ${sizeWords(effectiveBytes(choice.depth))}`
}

function select (id: string, label: string, options: ReadonlyArray<{ value: string, text: string }>, chosen: string, change: (value: string) => void): HTMLElement {
  const field = h('select', { className: 'select', id, ariaLabel: label })
  for (const option of options) field.append(h('option', { value: option.value, textContent: option.text }))
  field.value = chosen
  field.addEventListener('change', () => { change(field.value) })
  return field
}

/** Seconds as `m:ss`. */
const clock = (seconds: number): string => `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`

/** The minute in which the network learns of a new batch: the time left, counted down on the page, and what it says when the minute is over and the batch is still not usable. */
function countdown (endsAt: number): HTMLElement {
  const line = h('p', { className: 'storage-wait', role: 'status' })
  const draw = (): boolean => {
    const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))
    line.textContent = left > 0
      ? `Bought. The network needs a minute to know the batch before an upload can use it: ${clock(left)} left.`
      : 'Bought. The network is taking a little longer than a minute to know the batch.'
    return left > 0
  }
  if (draw()) {
    const timer = setInterval(() => { if (!line.isConnected || !draw()) clearInterval(timer) }, 1000)
  }
  return line
}

const WORKING: Readonly<Record<StorageView['phase'], string>> = {
  idle: '',
  waiting: '',
  quoting: 'Asking the node for a price…',
  confirming: 'Waiting for your answer to the question over this page.',
  buying: 'Paying. This takes a few minutes: the node sends two transactions and waits for the chain to take them.'
}

export function renderBuy (state: SettingsState): HTMLElement {
  const part = state.part<SwarmStoragePart>('swarmStorage')
  part.shown()
  const view = part.view
  if (view === null) return h('span', { className: 'muted', textContent: 'Checking…' })
  const busy = view.phase === 'quoting' || view.phase === 'confirming' || view.phase === 'buying'
  const quoted = view.quote
  const current = quoted !== undefined && quoted.size === part.size && quoted.days === part.days
  const sizes = select('storage-size', 'Size', SIZES.map((size) => ({ value: size.id, text: sizeLabel(size.id) })), part.size, (value) => { part.choose(value, part.days) })
  const days = select('storage-days', 'Duration', DURATIONS.map((count) => ({ value: String(count), text: `${String(count)} days` })), String(part.days), (value) => { part.choose(part.size, Number(value)) })
  const quote = h('button', { className: 'btn', type: 'button', id: 'storage-quote', textContent: 'Get a price', disabled: busy, onclick: () => { void part.quote() } })
  const buy = h('button', { className: 'btn primary', type: 'button', id: 'storage-buy', textContent: 'Buy', disabled: busy || !current || quoted?.buyable !== true, onclick: () => { void part.buy() } })
  return h('div', { className: 'storage-buy' },
    h('div', { className: 'storage-choice' }, sizes, days),
    h('div', { className: 'storage-actions' }, quote, buy),
    quoted === undefined ? null : h('p', { className: 'storage-quote', id: 'storage-quote-words', textContent: current ? quoted.words : 'That price was for another size or duration. Get a new price.' }),
    quoted?.shortfall === undefined || !current ? null : h('p', { className: 'problem', role: 'status', textContent: quoted.shortfall }),
    WORKING[view.phase] === '' ? null : h('p', { className: 'muted storage-working', role: 'status', textContent: WORKING[view.phase] }),
    view.waitEndsAt === undefined ? null : countdown(view.waitEndsAt),
    view.problem === undefined ? null : h('p', { className: 'problem', role: 'alert', id: 'storage-problem', textContent: view.problem }))
}

function batchRow (batch: BatchView): HTMLElement {
  return h('li', { className: 'storage-batch' },
    h('span', { className: `storage-state ${BATCH_CLASS[batch.state]}`, textContent: batch.words }),
    h('span', { className: 'muted', textContent: `${batch.holds}. ${batch.used}. ${batch.left}.` }))
}

export function renderBatches (state: SettingsState): HTMLElement {
  const part = state.part<SwarmStoragePart>('swarmStorage')
  part.shown()
  const view = part.view
  if (view === null) return h('span', { className: 'muted', textContent: 'Checking…' })
  if (view.batches.length === 0) return h('p', { className: 'muted', id: 'storage-batches', textContent: view.node === 'ready' ? 'No storage bought yet.' : 'The list needs the Swarm node to be running.' })
  return h('ul', { className: 'storage-batches', id: 'storage-batches' }, ...view.batches.map(batchRow))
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
