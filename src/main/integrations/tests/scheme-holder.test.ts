import { describe, expect, it } from 'vitest'
import { replaceActive } from '../../../integrations/registry-edit.js'
import type { Integration } from '../../../contracts/index.js'
import { askEachTimeRow } from '../builtins/link-schemes.js'
import { heldSchemes, holderWords, schemeHolder } from '../scheme-holder.js'
import { OTHER_ORIGIN, installed, seeded } from './support.js'

const chat: Integration = { type: 'link-scheme', id: 'chat', name: 'Chat app', schemes: ['tg'] }
const withChosenApp = (): ReturnType<typeof seeded> => {
  const chosen = replaceActive(seeded(askEachTimeRow('tg'), installed(chat, 'tg', OTHER_ORIGIN)), { id: `${OTHER_ORIGIN}#chat`, key: 'tg' })
  if (!chosen.ok) throw new Error('the app was not chosen')
  return chosen.entries
}

describe('who opens the links of a scheme', () => {
  it('is the app the person chose, named with the site it came from, before the program of the system', () => {
    const holder = schemeHolder(withChosenApp(), 'tg', () => 'Telegram Desktop')
    expect(holder).toEqual({ kind: 'chosen', name: 'Chat app', site: 'https://other.example' })
    expect(holder === undefined ? '' : holderWords(holder)).toBe('Chat app (from https://other.example)')
  })

  it('is the program the system hands them to, by the name it gives', () => {
    expect(schemeHolder(seeded(askEachTimeRow('tg')), 'tg', () => '  Telegram Desktop ')).toEqual({ kind: 'system', name: 'Telegram Desktop' })
    expect(holderWords({ kind: 'system', name: 'Telegram Desktop' })).toBe('Telegram Desktop')
  })

  it('is nobody when the browser only asks, when the system names no program, and when it cannot say', () => {
    const asking = seeded(askEachTimeRow('tg'))
    expect(schemeHolder(asking, 'tg', undefined)).toBeUndefined()
    expect(schemeHolder(asking, 'tg', () => undefined)).toBeUndefined()
    expect(schemeHolder(asking, 'tg', () => '  ')).toBeUndefined()
    expect(schemeHolder(asking, 'tg', () => { throw new Error('the system did not answer') })).toBeUndefined()
  })

  it('keeps the schemes of a list that someone holds, in their order', () => {
    expect(heldSchemes(seeded(askEachTimeRow('tg')), ['hidden', 'tg', 'otpauth'], (scheme) => scheme === 'otpauth' || scheme === 'tg' ? 'App' : undefined)).toEqual(['tg', 'otpauth'])
  })
})
