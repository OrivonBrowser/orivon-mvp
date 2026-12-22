// The sheets over a fake document: what is sent, that a typed key is cleared and never drawn again, and how a sign-in is followed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelsAnswer, ModelsState, SignInState } from '../../gui-wire.js'
import type { Ask } from '../client.js'
import { keySheet, localSheet, planSheet } from '../sheets.js'
import type { Sheet, SheetContext } from '../sheets.js'
import { FakeNode, installDocument, state } from './support.js'

beforeEach(installDocument)
afterEach(() => { vi.unstubAllGlobals() })

const KINDS: ModelsState['kinds'] = [{ kind: 'anthropic', label: 'Anthropic', flow: 'key', key: 'required' }, { kind: 'ollama', label: 'Ollama', flow: 'local', key: 'optional' }]
const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

interface Driven {
  readonly sheet: Sheet
  readonly root: FakeNode
  readonly sent: Ask[]
  readonly done: string[]
}

function drive (make: (ctx: SheetContext) => Sheet, answer: (ask: Ask) => Partial<ModelsAnswer> & { signIn?: SignInState } = () => ({ ok: true }), held: Partial<ModelsState> = {}): Driven {
  const sent: Ask[] = []
  const done: string[] = []
  const at = state({ kinds: KINDS, signInWords: { button: 'Continue with ChatGPT' }, ...held })
  const sheet = make({
    state: at,
    close: () => {},
    connected: (words) => { done.push(words) },
    send: async (ask) => {
      sent.push(ask)
      const { signIn, ...said } = answer(ask)
      return (said.ok === false ? { id: 'x', reason: '', words: '', ...said } : { id: 'x', ok: true, state: { ...at, signIn: signIn ?? { status: 'none' } } }) as ModelsAnswer
    }
  })
  return { sheet, root: sheet.element as unknown as FakeNode, sent, done }
}

const inputs = (root: FakeNode): { name: FakeNode, address: FakeNode, key: FakeNode } => {
  const [name, address, key] = root.named('input') as [FakeNode, FakeNode, FakeNode]
  return { name, address, key }
}

describe('adding a connection', () => {
  it('sends the key once, clears the field, and never draws it', async () => {
    const { root, sent, done } = drive(keySheet)
    const { key } = inputs(root)
    expect(key.type).toBe('password')
    key.value = 'sk-secret-0123456789'
    root.button('Add').onclick?.()
    await settle()
    expect(sent).toEqual([{ type: 'add', kind: 'anthropic', name: 'Anthropic', key: 'sk-secret-0123456789' }])
    expect(key.value).toBe('')
    expect(done).toEqual(['Connected Anthropic. Its key is kept and is not shown again.'])
    expect(root.text()).not.toContain('sk-secret')
    expect(JSON.stringify(done)).not.toContain('sk-secret')
  })

  it('puts a refusal in the host\'s words and keeps the key typed for another try', async () => {
    const { root, done } = drive(keySheet, () => ({ ok: false, reason: 'bad-key', words: 'That key cannot be used here.' }))
    inputs(root).key.value = 'sk-x'
    root.button('Add').onclick?.()
    await settle()
    expect(root.text()).toContain('That key cannot be used here.')
    expect(inputs(root).key.value).toBe('sk-x')
    expect(done).toEqual([])
  })

  it('sends a server\'s address and no empty key', async () => {
    const { root, sent } = drive(localSheet)
    inputs(root).address.value = ' http://localhost:1234/v1 '
    root.button('Add').onclick?.()
    await settle()
    expect(sent).toEqual([{ type: 'add', kind: 'ollama', name: 'Ollama', baseUrl: 'http://localhost:1234/v1' }])
  })

  it('says a key lasts this run only when the computer keeps none', () => {
    expect(drive(keySheet, undefined, { keysPersist: false }).root.text()).toContain('No system keyring is available')
    expect(drive(keySheet).root.text()).not.toContain('No system keyring is available')
  })
})

describe('the plan\'s sign-in', () => {
  const link = (root: FakeNode): FakeNode => root.named('a').find((node) => node.textContent === 'Open the sign-in page') as FakeNode

  it('starts on the button, gives the page as a link to press, and says it is connected when the sign-in is done', async () => {
    const { sheet, root, sent, done } = drive((ctx) => planSheet(ctx), () => ({ ok: true, signIn: { status: 'waiting', url: 'https://auth.openai.com/a' } }))
    expect(link(root).hidden).toBe(true)
    root.button('Continue with ChatGPT').onclick?.()
    await settle()
    expect(sent).toEqual([{ type: 'signIn' }])
    expect(link(root)).toMatchObject({ hidden: false, href: 'https://auth.openai.com/a' })
    sheet.update?.(state({ signIn: { status: 'done' } }))
    expect(done).toEqual(['Connected your ChatGPT plan.'])
  })

  it('says why a sign-in failed and offers the button again', async () => {
    const { sheet, root } = drive((ctx) => planSheet(ctx), () => ({ ok: true, signIn: { status: 'waiting', url: 'https://auth.openai.com/a' } }))
    root.button('Continue with ChatGPT').onclick?.()
    await settle()
    sheet.update?.(state({ signIn: { status: 'failed', words: 'that account is already connected' } }))
    expect(root.text()).toContain('that account is already connected')
    expect(root.button('Continue with ChatGPT').hidden).toBe(false)
    expect(link(root).hidden).toBe(true)
  })

  it('reads no outcome left from before it asked', () => {
    const { sheet, done } = drive((ctx) => planSheet(ctx), undefined, { signIn: { status: 'done' } })
    sheet.update?.(state({ signIn: { status: 'done' } }))
    expect(done).toEqual([])
  })

  it('signs one connection in again at once, and stops the sign-in when the person leaves', async () => {
    const { sheet, sent } = drive((ctx) => planSheet(ctx, 'model-1'), () => ({ ok: true, signIn: { status: 'waiting', url: 'https://auth.openai.com/a' } }))
    await settle()
    expect(sent).toEqual([{ type: 'signIn', connection: 'model-1' }])
    sheet.leave?.()
    expect(sent.at(-1)).toEqual({ type: 'cancelSignIn' })
  })

  it('cancels nothing when no sign-in was started', () => {
    const { sheet, sent } = drive((ctx) => planSheet(ctx))
    sheet.leave?.()
    expect(sent).toEqual([])
  })
})
