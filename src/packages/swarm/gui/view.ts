// How the package's own page draws what the node's page tells it: the node's state, the batches it lists with what they hold and how long they last, the uploads under way, and the node the person named. Each
// function writes into an element the document already holds (`page.ts`), so a box the person is typing in is never rebuilt. Everything shown is words the node's page wrote or this file's fixed words; a token is
// never drawn, since no view holds one.
import { daysLeftWords, sizeWords, stateWords } from '../../../protocols/swarm-node/storage-plan.js'
import type { BatchState } from '../../../protocols/swarm-node/storage-plan.js'
import type { GuiBatch, GuiUpload, GuiView } from '../gui-channel.js'
import type { OwnNodeForm } from './own-node-form.js'
import { CHECKING, LIST_NEEDS_NODE, NODE_WORDS, NO_STORAGE, OWN_ASKING, OWN_BUILTIN, OWN_CHECK, OWN_FORGET, OWN_LISTED, OWN_NONE_NAMED, OWN_NOT_ASKED, OWN_NO_STORAGE, OWN_OWN, OWN_TOKEN_KEPT, OWN_TOKEN_NONE, OWN_TOKEN_THIS_RUN, UPLOAD_SITE, UPLOAD_STATE } from './words.js'

type Child = Node | string | null | undefined | false

function h<K extends keyof HTMLElementTagNameMap> (tag: K, props: Partial<HTMLElementTagNameMap[K]> | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  if (props !== null) Object.assign(element, props)
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    element.append(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  return element
}

const BATCH_CLASS: Readonly<Record<BatchState, string>> = {
  none: '', waiting: 'is-waiting', usable: 'is-ok', 'nearly-full': 'is-warn', 'nearly-expired': 'is-warn', full: 'is-bad', expired: 'is-bad', rejected: 'is-bad'
}

const UPLOAD_CLASS: Readonly<Record<GuiUpload['phase'], string>> = { sending: 'is-waiting', paused: 'is-warn', done: 'is-ok', failed: 'is-bad' }

/** The browser's own node's state in words, with why when the node's page says. */
export function nodeWords (view: GuiView): string {
  const { state, why } = view.node
  return why === undefined ? NODE_WORDS[state] : `${NODE_WORDS[state]} ${why}`
}

export function drawNode (line: HTMLElement, view: GuiView | null): void {
  line.textContent = view === null ? CHECKING : nodeWords(view)
}

function batchRow (batch: GuiBatch): HTMLElement {
  return h('li', { className: 'storage-batch' },
    h('span', { className: `storage-state ${BATCH_CLASS[batch.state]}`, textContent: stateWords(batch.state) }),
    h('span', { className: 'muted', textContent: `Holds about ${sizeWords(batch.holds)}. ${String(batch.fill)}% of its fullest part used. ${daysLeftWords(batch.secondsLeft)}.` }))
}

/**
 * The batches of the node that publishes, or why there are none. The browser's own node that holds no storage says so, and one that is not running says the list needs it; a person who chose a node of their
 * own is shown that node's batches, and told when they name none, when it has not been asked yet (`asked`: opening the page asks it nothing) or when it lists none.
 */
export function drawBatches (box: HTMLElement, view: GuiView, asked = true): void {
  const own = view.own.chosen === 'own'
  if (own && !view.own.named) box.replaceChildren(h('p', { className: 'muted', textContent: OWN_NONE_NAMED }))
  else if (view.batches.length === 0) box.replaceChildren(h('p', { className: 'muted', textContent: own ? asked ? OWN_NO_STORAGE : OWN_NOT_ASKED : view.node.state === 'ready' ? NO_STORAGE : LIST_NEEDS_NODE }))
  else box.replaceChildren(...own ? [h('p', { className: 'muted', textContent: OWN_LISTED })] : [], h('ul', { className: 'storage-batches' }, ...view.batches.map(batchRow)))
}

const sizeOf = (bytes: number): string => bytes < 1024 ? `${String(bytes)} bytes` : sizeWords(bytes)

function uploadRow (upload: GuiUpload): HTMLElement {
  const files = `${String(upload.files)} ${upload.files === 1 ? 'file' : 'files'}, ${sizeOf(upload.bytes)}`
  return h('li', { className: 'storage-upload' },
    h('span', null,
      h('span', { className: `storage-state ${UPLOAD_CLASS[upload.phase]}`, textContent: UPLOAD_STATE[upload.phase] }),
      ' ',
      h('span', { className: 'muted storage-upload-site', textContent: UPLOAD_SITE })),
    h('span', { className: 'muted', textContent: `${files}. ${upload.words}` }))
}

/** The uploads to Swarm under way and those that just ended; the row that holds them is shown only while there are some. Returns whether one is still going on. */
export function drawUploads (row: HTMLElement, list: HTMLElement, view: GuiView): boolean {
  row.hidden = view.uploads.length === 0
  list.replaceChildren(...view.uploads.map(uploadRow))
  return view.uploads.some((upload) => upload.phase === 'sending' || upload.phase === 'paused')
}

/** The elements of the document the node of the person's own is drawn in; the forget button and the message are added and removed as the node's state asks. */
export interface OwnTargets {
  readonly state: HTMLElement
  readonly address: HTMLInputElement
  readonly token: HTMLInputElement
  readonly tokenHint: HTMLElement
  readonly actions: HTMLElement
  readonly check: HTMLButtonElement
  readonly builtin: HTMLButtonElement
  readonly own: HTMLButtonElement
  readonly forgetId: string
  readonly messageId: string
}

export interface OwnActions {
  readonly forget: () => void
}

/**
 * Draws the node the person named from `form`, each time the returned function is called: the node's sentence, the hint under the token box, the buttons as they stand, and the message of the last
 * action. The forget button is there only while a node is named and the message only while there is one; the boxes the person types in are not rebuilt.
 */
export function createOwnDrawing (targets: OwnTargets, form: OwnNodeForm, actions: OwnActions): () => void {
  let forget: HTMLButtonElement | undefined
  let message: HTMLElement | undefined
  return () => {
    const { view } = form
    if (view === null) {
      targets.state.textContent = CHECKING
      return
    }
    targets.state.textContent = view.words
    for (const box of [targets.address, targets.token]) box.disabled = false
    // The box the person is typing in is theirs until they leave it.
    if (document.activeElement !== targets.address) targets.address.value = form.addressShown()
    if (!form.holdsToken()) targets.token.value = ''
    targets.tokenHint.textContent = view.tokenKept ? `${OWN_TOKEN_KEPT}${view.tokenLasts ? '' : OWN_TOKEN_THIS_RUN}` : OWN_TOKEN_NONE
    targets.check.disabled = form.busy
    targets.check.textContent = form.busy ? OWN_ASKING : OWN_CHECK
    if (view.named && forget === undefined) {
      forget = h('button', { className: 'btn', type: 'button', id: targets.forgetId, textContent: OWN_FORGET, onclick: actions.forget })
      targets.actions.append(forget)
    } else if (!view.named && forget !== undefined) {
      forget.remove()
      forget = undefined
    }
    if (forget !== undefined) forget.disabled = form.busy
    for (const [button, kind] of [[targets.builtin, 'builtin'], [targets.own, 'own']] as const) {
      const pressed = view.chosen === kind
      button.className = pressed ? 'btn primary' : 'btn'
      button.setAttribute('aria-pressed', String(pressed))
      button.disabled = form.busy || (kind === 'own' && !view.named)
    }
    targets.builtin.textContent = OWN_BUILTIN
    targets.own.textContent = OWN_OWN
    // The last action's words sit under the buttons, and are gone when there are none.
    message?.remove()
    message = undefined
    if (form.message !== undefined) {
      message = h('p', { className: form.message.ok ? 'muted own-node-message' : 'problem own-node-message', id: targets.messageId, role: form.message.ok ? 'status' : 'alert', textContent: form.message.words })
      targets.actions.after(message)
    }
  }
}
