import { describe, expect, it } from 'vitest'
import { ALLOW, NOT_NOW, REFUSE_ALL, REFUSE_ALL_FACT, readCallerOf, readQuestion } from '../read-question.js'

describe('the question before a website is read', () => {
  const url = new URL('https://pages.example/a/b?q=1#frag')
  const question = readQuestion({ name: 'Page helper', site: 'https://agent.example' }, url)

  it('names who asks and the website, and shows the address in full', () => {
    expect(question.title).toBe('Read a web page?')
    expect(question.message).toContain('Page helper from https://agent.example')
    expect(question.message).toContain('https://pages.example')
    expect(question.detail).toBe('https://pages.example/a/b?q=1#frag')
  })

  it('has Not now as what Escape and a closed question mean, and the Allow button guarded', () => {
    expect(question.buttons).toEqual(['Allow', 'Not now'])
    expect(question.cancelId).toBe(NOT_NOW)
    expect(question.guarded).toEqual([ALLOW])
    expect(question.kind).toBe('consent')
  })

  it('does not let a long or empty name take the question over', () => {
    expect(readQuestion({ name: '' }, url).message).toContain('An integration')
    expect(readQuestion({ name: '   ' }, url).message).toContain('An integration')
    expect(readQuestion({ name: 'x'.repeat(5000), site: 'https://agent.example' }, url).message.length).toBeLessThan(400)
  })
})

describe('the question when a site asks for itself', () => {
  const url = new URL('https://pages.example/a/b?q=1')

  it('names the site by its origin in full, with no integration in it, and shows the address as for any caller', () => {
    const question = readQuestion({ site: 'https://app.example' }, url)
    expect(question.message).toBe('https://app.example wants to read https://pages.example. It will see the page as text, and the website will see the address below.')
    expect(question.message).not.toContain('integration')
    expect(question.detail).toBe('https://pages.example/a/b?q=1')
    expect(question.guarded).toEqual([ALLOW])
  })

  it('offers a site a third answer that refuses every website it asks about, says what it does in the question, and keeps Not now as the way out', () => {
    const question = readQuestion({ site: 'https://app.example' }, url)
    expect(question.buttons).toEqual(['Allow', 'Not now', 'Refuse all'])
    expect(question.buttons[REFUSE_ALL]).toBe('Refuse all')
    expect(question.cancelId, 'Escape and a closed question refuse this website alone').toBe(NOT_NOW)
    expect(question.guarded, 'a refusal needs no guard').toEqual([ALLOW])
    expect(question.doublePress).toBeUndefined()
    expect(question.facts).toEqual([REFUSE_ALL_FACT])
    expect(REFUSE_ALL_FACT).toMatch(/^Refuse all: .*every other website.*until Orivon closes$/)
    expect(question.facts?.every((fact) => fact.length <= 120), 'short, so it fits the smallest window').toBe(true)
  })

  it('offers it to no integration, an agent among them', () => {
    const helper = readQuestion({ name: 'Page helper', site: 'https://agent.example' }, url)
    const agent = readQuestion({ name: 'Orivon AI agent', site: 'https://builtin.example' }, url)
    for (const question of [helper, agent]) {
      expect(question.buttons).toEqual(['Allow', 'Not now'])
      expect(question.facts).toBeUndefined()
      expect(question.message).not.toContain('Refuse all')
    }
  })

  it('does not cut the origin of a site as it cuts the name an integration chose', () => {
    const origin = `https://${'a'.repeat(120)}.example`
    expect(readQuestion({ site: origin }, url).message.startsWith(`${origin} wants to read`)).toBe(true)
  })

  it('reads the caller from the principal: a site by its origin, an integration by its name and the site that offered it', () => {
    expect(readCallerOf('https://app.example', () => 'ignored')).toEqual({ site: 'https://app.example' })
    expect(readCallerOf('integration:https://agent.example#helper', () => 'Page helper')).toEqual({ name: 'Page helper', site: 'https://agent.example' })
    expect(readCallerOf('integration:https://agent.example#helper', () => undefined)).toEqual({ name: '', site: 'https://agent.example' })
    expect(readCallerOf('internal:agent', () => undefined)).toEqual({ name: '' })
  })

  it('never names a site by the name a caller lookup gives', () => {
    expect(readCallerOf('https://app.example', () => 'Orivon AI agent')).toEqual({ site: 'https://app.example' })
  })
})
