import { describe, expect, it } from 'vitest'
import { SETTINGS_CHANGED } from '../../node-settings-channel.js'
import type { SettingsAnswer } from '../../node-settings-channel.js'
import { NODE_DEFAULTS } from '../../node-values.js'
import { answerSettings } from '../settings-answer.js'
import { SETTINGS_KEY, createNodeSettingsStore } from '../settings.js'

function rig (): { say: (message: unknown) => void, posted: SettingsAnswer[], values: () => string | undefined } {
  const held = new Map<string, string>()
  const store = createNodeSettingsStore({ getItem: (key) => held.get(key) ?? null, setItem: (key, value) => { held.set(key, value) } })
  const posted: SettingsAnswer[] = []
  const listeners: Array<(event: { data: unknown }) => void> = []
  answerSettings({ postMessage: (message) => { posted.push(message) }, addEventListener: (_type, listener) => { listeners.push(listener) } }, store)
  return { posted, say: (message) => { for (const listener of listeners) listener({ data: message }) }, values: () => held.get(SETTINGS_KEY) }
}

describe('the node\'s page answering the package\'s own page about the settings', () => {
  it('tells the values on a view', () => {
    const { say, posted } = rig()
    say({ id: 'a', type: 'view' })
    expect(posted).toEqual([{ id: 'a', ok: true, view: NODE_DEFAULTS }])
  })

  it('keeps a value on a set, answers with the values now, and tells every page the values changed', () => {
    const { say, posted } = rig()
    say({ id: 'b', type: 'set', setting: 'announce', value: false })
    const now = { ...NODE_DEFAULTS, keepAnnounced: false }
    expect(posted).toEqual([{ id: 'b', ok: true, view: now }, { id: SETTINGS_CHANGED, ok: true, view: now }])
  })

  it('does not tell the other pages when a set changed nothing', () => {
    const { say, posted } = rig()
    say({ id: 'c', type: 'set', setting: 'announce', value: true })
    expect(posted).toEqual([{ id: 'c', ok: true, view: NODE_DEFAULTS }])
  })

  it('says why it did not keep a value, and keeps nothing', () => {
    const { say, posted, values } = rig()
    say({ id: 'd', type: 'set', setting: 'relay', value: 'nope' })
    say({ id: 'e', type: 'set', setting: 'announce', value: { evil: true } })
    expect(posted).toEqual([{ id: 'd', ok: false, reason: 'not-kept' }, { id: 'e', ok: false, reason: 'not-accepted' }])
    expect(values()).toBeUndefined()
  })

  it('answers nothing to a message that is not an ask: another page\'s answer, a setting it has no name for, an id with nothing in it', () => {
    const { say, posted } = rig()
    say({ id: 'f', ok: true, view: NODE_DEFAULTS })
    say({ id: 'g', type: 'set', setting: 'secrets', value: true })
    say({ id: '', type: 'view' })
    say(null)
    say('view')
    expect(posted).toEqual([])
  })
})
