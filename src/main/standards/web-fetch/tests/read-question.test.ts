import { describe, expect, it } from 'vitest'
import { ALLOW, NOT_NOW, readQuestion } from '../read-question.js'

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
