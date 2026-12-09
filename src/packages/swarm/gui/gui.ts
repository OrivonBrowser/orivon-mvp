// The package's own page, joined to its document: it asks the node's page what it shows (the node's state, the batches, the uploads, the node the person named) and carries each action to it over the channel of
// the origin, and draws the answers (`view.ts`). The node's page keeps the values and decides every answer. The token typed for the node of the person's own is read from its box into the one ask of a check,
// the box is emptied at once, and it is kept nowhere else: not in this page, not in what the node's page answers.
import { GUI_CHANNEL } from '../gui-channel.js'
import type { GuiView } from '../gui-channel.js'
import { createGuiClient } from './client.js'
import { GUI_IDS } from './ids.js'
import { OwnNodeForm } from './own-node-form.js'
import { createOwnDrawing, drawBatches, drawNode, drawUploads } from './view.js'
import { NODE_SILENT, OWN_ADDRESS_PLACEHOLDER } from './words.js'

/** How long the page waits for the node's page to answer: a look is answered from memory, a read may start the node (the node's page holds it to its own limit), a check asks a node that may be slow. */
const WAITS = { look: 2_500, read: 15_000, act: 45_000 }
/** An upload under way is looked at again this often, so the page says when it has gone from sending to waiting for credit. */
const UPLOAD_RECHECK_MS = 5_000
/** The node's page starts with the browser and may not be answering yet when this page opens: the first look is made again this often, this many times, before the page says it did not answer. */
const LOOK_AGAIN_MS = 3_000
const LOOK_TRIES = 5

const found = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const client = createGuiClient({
  channel: new BroadcastChannel(GUI_CHANNEL),
  waits: WAITS,
  after: (run, ms) => { setTimeout(run, ms) },
  newId: () => crypto.randomUUID()
})

const status = found(GUI_IDS.status)
const nodeLine = found(GUI_IDS.nodeLine)
const refresh = found<HTMLButtonElement>(GUI_IDS.refresh)
const batches = found(GUI_IDS.batches)
const uploadsList = found(GUI_IDS.uploads)
const uploadsRow = uploadsList.closest('.row') as HTMLElement
const own = GUI_IDS.own
const address = found<HTMLInputElement>(own.address)
const token = found<HTMLInputElement>(own.token)
const checkButton = found<HTMLButtonElement>(own.check)
address.placeholder = OWN_ADDRESS_PLACEHOLDER

let drawOwn: () => void = () => {}
const form = new OwnNodeForm(client, () => { drawOwn() })
drawOwn = createOwnDrawing({
  state: found(own.state), address, token, tokenHint: found(own.tokenHint), actions: found(own.actions), check: checkButton, builtin: found<HTMLButtonElement>(own.builtin), own: found<HTMLButtonElement>(own.own),
  forgetId: own.forget, messageId: own.message
}, form, { forget: () => { void form.forget() } })

let current: GuiView | null = null
/** Whether the batches have been read since the page opened. The node of the person's own is asked for them only then: opening the page asks it nothing. */
let asked = false
let watching: ReturnType<typeof setInterval> | undefined

function show (view: GuiView): void {
  const before = current
  current = view
  status.textContent = ''
  drawNode(nodeLine, view)
  drawBatches(batches, view, asked)
  const going = drawUploads(uploadsRow, uploadsList, view)
  refresh.disabled = false
  form.take(view.own)
  if (going && watching === undefined) watching = setInterval(() => { void look() }, UPLOAD_RECHECK_MS)
  if (!going && watching !== undefined) { clearInterval(watching); watching = undefined }
  // A browser's own node that finished starting while the list was empty has a list to read now, and so has a node that publishes since the person chose another, or named another.
  const started = before !== null && view.own.chosen !== 'own' && before.node.state !== 'ready' && view.node.state === 'ready' && view.batches.length === 0
  const moved = before !== null && (before.own.chosen !== view.own.chosen || before.own.url !== view.own.url)
  if (started || moved) void read()
}

async function look (): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    const outcome = await client.view()
    if (outcome.ok) { show(outcome.view); return }
    // A page that has shown the node once keeps what it showed; one that has shown nothing asks again a few times before it says so, and then leaves the button that asks again.
    if (current !== null) return
    if (tries >= LOOK_TRIES) {
      status.textContent = outcome.reason ?? ''
      if (outcome.reason === undefined) nodeLine.textContent = NODE_SILENT
      refresh.disabled = false
      return
    }
    await new Promise<void>((resolve) => { setTimeout(resolve, LOOK_AGAIN_MS) })
  }
}

/** The first look, and the one the button makes while the node's page has not answered yet; the batches are read once it has. */
async function open (): Promise<void> {
  status.textContent = ''
  refresh.disabled = true
  drawNode(nodeLine, null)
  await look()
  // The node of the person's own is asked when they press the button, not by the page opening.
  if (current !== null && current.own.chosen !== 'own') await read()
}

async function read (): Promise<void> {
  const outcome = await client.read()
  if (outcome.ok) {
    asked = true
    show(outcome.view)
  } else {
    status.textContent = outcome.reason ?? NODE_SILENT
  }
}

address.addEventListener('input', () => {
  form.typedAddress(address.value)
  if (!form.holdsToken()) token.value = ''
})
token.addEventListener('input', () => { form.typedToken(token.value) })
for (const box of [address, token]) box.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !form.busy) void form.check() })
checkButton.addEventListener('click', () => { void form.check() })
found(own.builtin).addEventListener('click', () => { void form.choose('builtin') })
found(own.own).addEventListener('click', () => { void form.choose('own') })
refresh.addEventListener('click', () => { void (current === null ? open() : read()) })
client.onChanged(show)

// Until the node's page has answered, the page only says it is checking. The first look starts nothing, and neither does the read that follows: the browser's own node is asked for its batches only while it runs, and the person's own node only once they press the button.
drawOwn()
void open()
