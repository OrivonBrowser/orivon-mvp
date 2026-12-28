import { describe, expect, it } from 'vitest'
import { GUI_CHANNEL, LISTED_BATCHES, LISTED_UPLOADS, MAX_ADDRESS, MAX_TOKEN, answerOf, askOf, viewOf } from '../../gui-channel.js'
import type { GuiView } from '../../gui-channel.js'

const OWN = { chosen: 'builtin', named: false, tokenKept: false, tokenLasts: false, checking: false, words: 'No node of yours is named.' }
const VIEW: GuiView = { node: { state: 'ready' }, batches: [{ state: 'usable', holds: 4_000_000, fill: 12, secondsLeft: 86_400 * 30 }], uploads: [{ phase: 'sending', words: 'Uploading.', bytes: 10, files: 1 }], own: { ...OWN, chosen: 'builtin', url: undefined, shown: undefined, road: undefined } as GuiView['own'] }

describe('what the package\'s own page asks the node\'s page', () => {
  it('is one channel of the origin, named for the Swarm page', () => {
    expect(GUI_CHANNEL).toBe('orivon-swarm-page')
  })

  it('takes a look, a read, a check, a choice of either node and forgetting, each with an id of at most 64 characters', () => {
    expect(askOf({ id: 'a', type: 'view' })).toEqual({ id: 'a', type: 'view' })
    expect(askOf({ id: 'a', type: 'read' })).toEqual({ id: 'a', type: 'read' })
    expect(askOf({ id: 'a', type: 'forget' })).toEqual({ id: 'a', type: 'forget' })
    expect(askOf({ id: 'a', type: 'choose', node: 'own' })).toEqual({ id: 'a', type: 'choose', node: 'own' })
    expect(askOf({ id: 'a', type: 'choose', node: 'builtin' })).toEqual({ id: 'a', type: 'choose', node: 'builtin' })
    expect(askOf({ id: 'a', type: 'check', url: 'http://192.168.1.20:1633', token: 'tok-1' })).toEqual({ id: 'a', type: 'check', url: 'http://192.168.1.20:1633', token: 'tok-1' })
    for (const bad of [{ type: 'view' }, { id: '', type: 'view' }, { id: 'x'.repeat(65), type: 'view' }, { id: 'a', type: 'choose', node: 'other' }, { id: 'a', type: 'set' }, { id: 5, type: 'view' }, null, 'view']) expect(askOf(bad)).toBeUndefined()
  })

  it('refuses a check whose address or token is not text or is longer than the boxes allow, and one of a kind the page never sends', () => {
    expect(askOf({ id: 'a', type: 'check', url: 5, token: '' })).toBeUndefined()
    expect(askOf({ id: 'a', type: 'check', url: '', token: 5 })).toBeUndefined()
    expect(askOf({ id: 'a', type: 'check', url: 'u'.repeat(MAX_ADDRESS + 1), token: '' })).toBeUndefined()
    expect(askOf({ id: 'a', type: 'check', url: '', token: 't'.repeat(MAX_TOKEN + 1) })).toBeUndefined()
    expect(askOf({ id: 'a', type: 'check', url: 'u'.repeat(MAX_ADDRESS), token: 't'.repeat(MAX_TOKEN) })).toBeDefined()
  })
})

describe('what the node\'s page answers', () => {
  it('reads a view whole, with its batches, its uploads and the node the person named', () => {
    expect(answerOf({ id: 'a', ok: true, view: VIEW })).toEqual({ id: 'a', ok: true, view: VIEW })
    expect(answerOf({ id: '', ok: true, view: VIEW })).toEqual({ id: '', ok: true, view: VIEW })
  })

  it('reads the words an action said beside the view, and a refusal as its reason', () => {
    expect(answerOf({ id: 'a', ok: true, view: VIEW, said: { ok: false, words: 'Nothing answered at that address.' } })).toEqual({ id: 'a', ok: true, view: VIEW, said: { ok: false, words: 'Nothing answered at that address.' } })
    expect(answerOf({ id: 'a', ok: false, reason: 'no' })).toEqual({ id: 'a', ok: false, reason: 'no' })
    expect(answerOf({ id: 'a', ok: true, view: VIEW, said: { ok: 'yes', words: 'x' } })).toBeUndefined()
  })

  it('leaves unread a view that holds a state it does not know, a batch or upload that is not one, or more of either than the page lists', () => {
    expect(viewOf({ ...VIEW, node: { state: 'asleep' } })).toBeUndefined()
    expect(viewOf({ ...VIEW, node: { state: 'off', why: 5 } })).toBeUndefined()
    expect(viewOf({ ...VIEW, batches: [{ state: 'rich', holds: 1, fill: 1, secondsLeft: 1 }] })).toBeUndefined()
    expect(viewOf({ ...VIEW, batches: [{ state: 'usable', holds: -1, fill: 1, secondsLeft: 1 }] })).toBeUndefined()
    expect(viewOf({ ...VIEW, uploads: [{ phase: 'lost', words: '', bytes: 0, files: 0 }] })).toBeUndefined()
    expect(viewOf({ ...VIEW, batches: Array.from({ length: LISTED_BATCHES + 1 }, () => VIEW.batches[0]) })).toBeUndefined()
    expect(viewOf({ ...VIEW, uploads: Array.from({ length: LISTED_UPLOADS + 1 }, () => VIEW.uploads[0]) })).toBeUndefined()
    expect(viewOf({ ...VIEW, own: { ...OWN, named: 'yes' } })).toBeUndefined()
    expect(viewOf({ ...VIEW, own: undefined })).toBeUndefined()
  })

  it('drops a field a view carries beyond what the page shows, so a reference or a token an answer carried never reaches the page', () => {
    const read = viewOf({ ...VIEW, uploads: [{ ...VIEW.uploads[0], reference: 'a'.repeat(64), site: 'https://x.example' }], own: { ...VIEW.own, token: 'tok-9f2c7a1e5b3d' } })
    expect(JSON.stringify(read)).not.toMatch(/tok-9f2c7a1e5b3d|aaaaaaaa|x\.example/)
  })
})
