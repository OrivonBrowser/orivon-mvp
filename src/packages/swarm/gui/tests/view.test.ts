import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../../renderer/tests/fake-dom.js'
import type { GuiBatch, GuiUpload, GuiView } from '../../gui-channel.js'
import { OwnNodeForm } from '../own-node-form.js'
import { createOwnDrawing, drawBatches, drawNode, drawUploads, nodeWords } from '../view.js'
import { CHECKING, LIST_NEEDS_NODE, NODE_WORDS, NO_STORAGE, OWN_LISTED, OWN_NONE_NAMED, OWN_NOT_ASKED, OWN_NO_STORAGE } from '../words.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what the page is made of.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const EMPTY = { chosen: 'builtin', named: false, url: undefined, shown: undefined, road: undefined, tokenKept: false, tokenLasts: false, checking: false, words: 'No node of yours is named.' } as const
const KEPT = { ...EMPTY, named: true, url: 'http://192.168.1.20:1633', shown: 'http://192.168.1.20:1633', road: 'local', words: 'Your node answered as a Swarm node.' } as const
const VIEW: GuiView = { node: { state: 'ready' }, batches: [], uploads: [], own: EMPTY }
const BATCH: GuiBatch = { state: 'usable', holds: 4 * 1024 * 1024 * 1024, fill: 12, secondsLeft: 86_400 * 30 }
const UPLOAD: GuiUpload = { phase: 'paused', words: 'Waiting for credit.', bytes: 9, files: 1 }

const el = (): FakeNode => new FakeNode('div')
const asNode = (node: FakeNode): HTMLElement => node as unknown as HTMLElement
const texts = (root: FakeNode): string[] => root.kids.map((kid) => kid.textContent)

describe('the node\'s state on the package page', () => {
  it('says each state in words, and why when the node\'s page says', () => {
    for (const state of ['off', 'starting', 'ready', 'failed'] as const) expect(nodeWords({ ...VIEW, node: { state } })).toBe(NODE_WORDS[state])
    expect(nodeWords({ ...VIEW, node: { state: 'ready' } })).toBe('The Swarm node is running.')
    expect(nodeWords({ ...VIEW, node: { state: 'off', why: 'It starts when a Swarm address or a publish needs it.' } })).toBe('The Swarm node is not running. It starts when a Swarm address or a publish needs it.')
    expect(nodeWords({ ...VIEW, node: { state: 'failed', why: 'the node stopped with exit code 1' } })).toBe('The Swarm node could not start. the node stopped with exit code 1')
  })

  it('shows only that it is checking before the node\'s page has answered', () => {
    const line = el()
    drawNode(asNode(line), null)
    expect(line.textContent).toBe(CHECKING)
    drawNode(asNode(line), VIEW)
    expect(line.textContent).toBe('The Swarm node is running.')
  })
})

describe('the batches the node holds', () => {
  it('says there is no storage for a running node and that the list needs a node that runs for any other', () => {
    const box = el()
    drawBatches(asNode(box), VIEW)
    expect(box.textContent).toBe(NO_STORAGE)
    for (const state of ['off', 'starting', 'failed'] as const) {
      drawBatches(asNode(box), { ...VIEW, node: { state } })
      expect(box.textContent, state).toBe(LIST_NEEDS_NODE)
    }
  })

  it('lists each batch with its state, what it holds, how full its fullest part is and how long it lasts', () => {
    const box = el()
    drawBatches(asNode(box), { ...VIEW, batches: [BATCH, { ...BATCH, state: 'nearly-expired', fill: 90, secondsLeft: 86_400 }, { ...BATCH, state: 'expired', secondsLeft: 0 }] })
    const list = box.kids[0] as FakeNode
    expect(list.tag).toBe('ul')
    expect(list.kids).toHaveLength(3)
    const [first, second, third] = list.kids as [FakeNode, FakeNode, FakeNode]
    expect(first.kids[0]?.textContent).toBe('Ready to upload to.')
    expect(first.kids[1]?.textContent).toBe('Holds about 4 GB. 12% of its fullest part used. 30 days left.')
    expect(second.kids[0]?.classes.has('is-warn')).toBe(true)
    expect(second.kids[1]?.textContent).toMatch(/90% of its fullest part used\. 1 day left\.$/)
    expect(third.kids[0]?.classes.has('is-bad')).toBe(true)
    expect(third.kids[1]?.textContent).toMatch(/none left\.$/)
  })
})

describe('the batches while the person\'s own node publishes', () => {
  const OWN = { ...KEPT, chosen: 'own' } as const

  it('lists the batches of their node under a line that says whose they are, whatever the browser\'s own node is doing', () => {
    const box = el()
    drawBatches(asNode(box), { ...VIEW, node: { state: 'off' }, batches: [BATCH], own: OWN })
    expect(box.kids).toHaveLength(2)
    expect((box.kids[0] as FakeNode).textContent).toBe(OWN_LISTED)
    expect((box.kids[1] as FakeNode).tag).toBe('ul')
  })

  it('says the node lists no storage, in the words for their node and not the browser\'s own, running or not', () => {
    const box = el()
    for (const state of ['off', 'ready'] as const) {
      drawBatches(asNode(box), { ...VIEW, node: { state }, own: OWN })
      expect(box.textContent, state).toBe(OWN_NO_STORAGE)
    }
  })

  it('says their node is asked when they press the button, not by opening the page, until the page has asked it', () => {
    const box = el()
    drawBatches(asNode(box), { ...VIEW, own: OWN }, false)
    expect(box.textContent).toBe(OWN_NOT_ASKED)
    drawBatches(asNode(box), { ...VIEW, own: OWN }, true)
    expect(box.textContent).toBe(OWN_NO_STORAGE)
  })

  it('says none is named when they chose their own node and named none, and lists nothing of the browser\'s own node', () => {
    const box = el()
    drawBatches(asNode(box), { ...VIEW, batches: [BATCH], own: { ...EMPTY, chosen: 'own' } })
    expect(box.textContent).toBe(OWN_NONE_NAMED)
    expect(box.kids).toHaveLength(1)
  })
})

describe('the uploads under way', () => {
  it('hides its row until there is an upload, and says whether one is still going on', () => {
    const row = el()
    const list = el()
    expect(drawUploads(asNode(row), asNode(list), VIEW)).toBe(false)
    expect(row.hidden).toBe(true)
    expect(drawUploads(asNode(row), asNode(list), { ...VIEW, uploads: [UPLOAD] })).toBe(true)
    expect(row.hidden).toBe(false)
    expect(drawUploads(asNode(row), asNode(list), { ...VIEW, uploads: [{ ...UPLOAD, phase: 'done' }, { ...UPLOAD, phase: 'failed' }] })).toBe(false)
  })

  it('words an upload as its phase, a folder, its size and the node page\'s sentence, and nothing of a site or a reference', () => {
    const row = el()
    const list = el()
    drawUploads(asNode(row), asNode(list), { ...VIEW, uploads: [UPLOAD, { phase: 'sending', words: 'Sending.', bytes: 3 * 1024 * 1024, files: 4 }] })
    const [paused, sending] = list.kids as [FakeNode, FakeNode]
    expect(paused.kids[0]?.kids.map((kid) => kid.textContent).join('')).toBe('Waiting A folder')
    expect(paused.kids[1]?.textContent).toBe('1 file, 9 bytes. Waiting for credit.')
    expect(sending.kids[0]?.textContent).toMatch(/^Uploading/)
    expect(sending.kids[1]?.textContent).toMatch(/^4 files, 3 MB\. Sending\.$/)
    expect(paused.kids[0]?.kids[0]?.classes.has('is-warn')).toBe(true)
  })
})

function own (): { form: OwnNodeForm, draw: () => void, targets: ReturnType<typeof targetsOf>, forgets: () => number } {
  const targets = targetsOf()
  let forgets = 0
  const form: OwnNodeForm = new OwnNodeForm({ check: async () => ({ ok: false, reason: undefined }), choose: async () => ({ ok: false, reason: undefined }), forget: async () => ({ ok: false, reason: undefined }) }, () => { draw() })
  const draw = createOwnDrawing(targets, form, { forget: () => { forgets += 1 } })
  return { form, draw, targets, forgets: () => forgets }
}

function targetsOf () {
  const root = el()
  const make = (tag: string): FakeNode => { const node = new FakeNode(tag); root.append(node); return node }
  const state = make('p')
  const actions = make('div')
  const address = make('input')
  const token = make('input')
  const check = make('button')
  const builtin = make('button')
  const ownButton = make('button')
  const hint = make('span')
  const asInput = (node: FakeNode): HTMLInputElement => node as unknown as HTMLInputElement
  const asButton = (node: FakeNode): HTMLButtonElement => node as unknown as HTMLButtonElement
  return { root, state: asNode(state), actions: asNode(actions), address: asInput(address), token: asInput(token), check: asButton(check), builtin: asButton(builtin), own: asButton(ownButton), tokenHint: asNode(hint), forgetId: 'own-node-forget', messageId: 'own-node-message', nodes: { state, actions, address, token, check, builtin, own: ownButton, hint } }
}

describe('the node of the person\'s own on the package page', () => {
  it('shows only that it is checking until the node\'s page has told it, with the boxes off', () => {
    const { draw, targets } = own()
    draw()
    expect(targets.state.textContent).toBe(CHECKING)
  })

  it('says the node page\'s sentence, offers no forget and no use of a node that is not named, and presses the browser\'s own node', () => {
    const { form, targets } = own()
    form.take(EMPTY)
    expect(targets.state.textContent).toBe('No node of yours is named.')
    expect(targets.actions.children).toHaveLength(0)
    expect(targets.own.disabled).toBe(true)
    expect(targets.builtin.getAttribute('aria-pressed')).toBe('true')
    expect(targets.own.getAttribute('aria-pressed')).toBe('false')
    expect(targets.tokenHint.textContent).toBe('Only for a node in restricted mode. It is sealed on this computer and sent to the node alone.')
  })

  it('shows the node that is kept in the address box, a forget button only while one is named, and the token hint without the token', () => {
    const { form, targets } = own()
    form.take({ ...KEPT, tokenKept: true, tokenLasts: true })
    expect(targets.address.value).toBe('http://192.168.1.20:1633')
    expect(targets.token.value).toBe('')
    expect(targets.actions.children).toHaveLength(1)
    expect(targets.own.disabled).toBe(false)
    expect(targets.tokenHint.textContent).toBe('A token is kept for this node and is not shown again. Leave the box empty to keep it.')
    form.take({ ...KEPT, tokenKept: true, tokenLasts: false })
    expect(targets.tokenHint.textContent).toMatch(/It lasts until Orivon closes, because this computer has no keyring to seal it with\.$/)
    form.take(EMPTY)
    expect(targets.actions.children).toHaveLength(0)
  })

  it('empties the token box when another address is typed, so the box shows what the form holds', () => {
    const { form, targets } = own()
    form.take(EMPTY)
    form.typedAddress('http://192.168.1.20:1633')
    form.typedToken('tok-9f2c7a1e5b3d')
    targets.token.value = 'tok-9f2c7a1e5b3d'
    form.take(EMPTY)
    expect(targets.token.value).toBe('tok-9f2c7a1e5b3d')
    form.typedAddress('http://192.168.1.21:1633')
    form.take(EMPTY)
    expect(targets.token.value).toBe('')
  })

  it('draws a message under the buttons only while the last action left one, and as an alert when it failed', async () => {
    const { form, targets } = own()
    const messages = (): FakeNode[] => (targets.state.parentElement as unknown as FakeNode).kids.filter((kid) => (kid as unknown as { id?: string }).id === 'own-node-message')
    form.take(KEPT)
    expect(messages()).toHaveLength(0)
    await form.forget()
    expect(messages()).toHaveLength(1)
    expect(messages()[0]?.classes.has('problem')).toBe(true)
    expect(messages()[0]?.textContent).toMatch(/did not answer/)
    form.take(KEPT)
    expect(messages()).toHaveLength(1)
  })

  it('asks the page to forget the node when its button is pressed, and holds its buttons while an action waits', async () => {
    const { form, targets, forgets } = own()
    form.take(KEPT)
    const forget = targets.actions.children[0] as unknown as FakeNode
    expect(forget.textContent).toBe('Forget this node')
    ;(forget as unknown as { onclick: () => void }).onclick()
    expect(forgets()).toBe(1)
    const pending = form.choose('own')
    expect(targets.check.disabled).toBe(true)
    expect(targets.check.textContent).toBe('Asking…')
    expect(targets.own.disabled).toBe(true)
    await pending
    expect(targets.check.disabled).toBe(false)
    expect(targets.check.textContent).toBe('Check and keep')
  })
})
