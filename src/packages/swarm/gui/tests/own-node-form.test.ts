import { describe, expect, it, vi } from 'vitest'
import type { GuiView } from '../../gui-channel.js'
import type { Outcome } from '../client.js'
import { OwnNodeForm } from '../own-node-form.js'
import { NODE_SILENT } from '../words.js'

const EMPTY = { chosen: 'builtin', named: false, url: undefined, shown: undefined, road: undefined, tokenKept: false, tokenLasts: false, checking: false, words: 'No node of yours is named.' } as const
const KEPT = { ...EMPTY, named: true, url: 'http://192.168.1.20:1633', shown: 'http://192.168.1.20:1633', road: 'local', words: 'Your node answered as a Swarm node.' } as const

const viewOf = (own: GuiView['own']): GuiView => ({ node: { state: 'ready' }, batches: [], uploads: [], own })
const answered = (own: GuiView['own'], said?: { ok: boolean, words: string }): Outcome => ({ ok: true, view: viewOf(own), ...(said === undefined ? {} : { said }) })

function form (...outcomes: Outcome[]): { form: OwnNodeForm, check: ReturnType<typeof vi.fn>, choose: ReturnType<typeof vi.fn>, forget: ReturnType<typeof vi.fn>, redraws: () => number } {
  let redraws = 0
  const next = async (): Promise<Outcome> => outcomes.shift() ?? { ok: false, reason: undefined }
  const check = vi.fn(next)
  const choose = vi.fn(next)
  const forget = vi.fn(next)
  return { form: new OwnNodeForm({ check, choose, forget }, () => { redraws += 1 }), check, choose, forget, redraws: () => redraws }
}

describe('the node of the person\'s own, as the package page holds it', () => {
  it('knows nothing of the node until the node\'s page has told it, and keeps the view it is told', () => {
    const { form: f, redraws } = form()
    expect(f.view).toBeNull()
    f.take(EMPTY)
    expect(f.view).toEqual(EMPTY)
    expect(redraws()).toBe(1)
  })

  it('shows the node that is kept in the box until the person types another address', () => {
    const { form: f } = form()
    f.take(KEPT)
    expect(f.addressShown()).toBe('http://192.168.1.20:1633')
    f.typedAddress('http://192.168.1.21:1633')
    expect(f.addressShown()).toBe('http://192.168.1.21:1633')
    f.typedAddress('')
    expect(f.addressShown()).toBe('')
  })

  it('sends the address and the token that were typed to be checked, and shows the node page\'s words', async () => {
    const { form: f, check, redraws } = form(answered(KEPT, { ok: true, words: 'Your node answered as a Swarm node.' }))
    f.take(EMPTY)
    f.typedAddress('http://192.168.1.20:1633')
    f.typedToken('tok-9f2c7a1e5b3d')
    await f.check()
    expect(check).toHaveBeenLastCalledWith('http://192.168.1.20:1633', 'tok-9f2c7a1e5b3d')
    expect(f.view).toEqual(KEPT)
    expect(redraws()).toBeGreaterThanOrEqual(3)
    expect(f.busy).toBe(false)
  })

  it('says the sentence of a kept node once: the view holds it, and the message adds nothing when it only repeats it', async () => {
    const { form: f } = form(answered(KEPT, { ok: true, words: KEPT.words }))
    f.take(EMPTY)
    await f.check()
    expect(f.view?.words).toBe('Your node answered as a Swarm node.')
    expect(f.message).toBeUndefined()
  })

  it('keeps a message that says more than the view does, and every failure', async () => {
    const { form: f } = form(answered({ ...KEPT, chosen: 'own' }, { ok: true, words: 'Your node publishes.' }), answered(KEPT, { ok: false, words: KEPT.words }))
    f.take(KEPT)
    await f.choose('own')
    expect(f.message).toEqual({ ok: true, words: 'Your node publishes.' })
    await f.forget()
    expect(f.message).toEqual({ ok: false, words: KEPT.words })
  })

  it('sends the token with the one check it was typed for, whatever the answer, and keeps the address typed so it can be fixed', async () => {
    const bad = answered(EMPTY, { ok: false, words: 'Nothing answered at that address.' })
    const { form: f, check } = form(bad, bad, answered(KEPT, { ok: true, words: 'ok' }))
    f.typedAddress('http://192.168.1.20:1633')
    f.typedToken('tok-9f2c7a1e5b3d')
    await f.check()
    expect(check).toHaveBeenLastCalledWith('http://192.168.1.20:1633', 'tok-9f2c7a1e5b3d')
    expect(f.message).toEqual({ ok: false, words: 'Nothing answered at that address.' })
    expect(f.addressShown()).toBe('http://192.168.1.20:1633')
    expect(f.holdsToken()).toBe(false)
    await f.check()
    expect(check).toHaveBeenLastCalledWith('http://192.168.1.20:1633', '')
    f.typedToken('tok-again')
    await f.check()
    expect(check).toHaveBeenLastCalledWith('http://192.168.1.20:1633', 'tok-again')
    // A node that was kept is shown from the view again, not from what was typed.
    expect(f.addressShown()).toBe(KEPT.url)
  })

  it('drops the token when the address it was typed with changes, so it never goes to another address', async () => {
    const { form: f, check } = form(answered(EMPTY, { ok: false, words: 'no' }))
    f.typedAddress('http://192.168.1.20:1633')
    f.typedToken('tok-9f2c7a1e5b3d')
    expect(f.holdsToken()).toBe(true)
    f.typedAddress('http://192.168.1.20:1633')
    expect(f.holdsToken()).toBe(true)
    f.typedAddress('http://192.168.1.21:1633')
    expect(f.holdsToken()).toBe(false)
    await f.check()
    expect(check).toHaveBeenLastCalledWith('http://192.168.1.21:1633', '')
  })

  it('is busy while an action waits, and says the node\'s page did not answer when it does not', async () => {
    const { form: f } = form({ ok: false, reason: undefined })
    f.take(KEPT)
    const pending = f.forget()
    expect(f.busy).toBe(true)
    await pending
    expect(f.busy).toBe(false)
    expect(f.message).toEqual({ ok: false, words: NODE_SILENT })
    expect(f.view).toEqual(KEPT)
  })

  it('says the node\'s page\'s own reason when it refuses an action', async () => {
    const { form: f } = form({ ok: false, reason: 'The Swarm node\'s page could not answer that.' })
    await f.choose('builtin')
    expect(f.message).toEqual({ ok: false, words: 'The Swarm node\'s page could not answer that.' })
  })

  it('has no way to buy, price or sign anything', () => {
    const { form: f } = form()
    expect('buy' in f || 'quote' in f || 'sign' in f).toBe(false)
  })
})
