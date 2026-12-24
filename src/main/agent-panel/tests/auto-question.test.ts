// The words of Auto's first question: the browser's own, naming what Auto lets go with no question and what still asks, with the way out first and answered by Escape.
import { describe, expect, it } from 'vitest'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { autoQuestionSpec, CANCEL, TURN_ON } from '../auto-question.js'

describe('Auto\'s first question', () => {
  const spec = autoQuestionSpec('Helper')

  it('names the agent in the title and the facts', () => {
    expect(spec.title).toBe('Turn on Auto for Helper?')
    expect(spec.facts).toEqual(['Agent: Helper'])
  })

  it('names the site the agent came from in the Agent fact', () => {
    expect(autoQuestionSpec('Helper', 'agent.example').facts).toEqual(['Agent: Helper from agent.example'])
  })

  it('says in plain words what goes ahead with no question', () => {
    expect(spec.message).toBe('In Auto, Helper goes ahead with no question when it changes something, reads a website, publishes, or reads an address it wrote itself.')
  })

  it('says what a page it reads can do, that a check before publishing belongs to the integration, that signing and paying still ask, and that the panel switches it back', () => {
    const lines = (spec.detail ?? '').split('\n')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toContain('A page it reads can steer it into sending what it knows or publishing')
    expect(lines[1]).toContain("The browser runs no check of what is published: a check before publishing is the publishing integration's own, if it runs one")
    expect(lines[2]).toContain('Signing with your Account and paying still ask you each time')
    expect(lines[3]).toContain('switch it back from the panel at any time')
  })

  it('has Cancel first and answered by Escape, Turn on Auto guarded against a stray press, and focus on the way out', () => {
    expect(spec.buttons).toEqual(['Cancel', 'Turn on Auto'])
    expect(CANCEL).toBe(0)
    expect(TURN_ON).toBe(1)
    expect(spec.cancelId).toBe(CANCEL)
    expect(spec.guarded).toEqual([TURN_ON])
    expect(spec.focus).toBe(CANCEL)
  })

  it('is a consent question drawn as a warning, which the panel keeps from being dressed up by a page', () => {
    expect(spec.kind).toBe('consent')
    expect(spec.warning).toBe(true)
  })

  it('survives the panel\'s own cleaning whole, so no word of it is cut', () => {
    const cleaned = normaliseSpec(spec)
    expect(cleaned.title).toBe(spec.title)
    expect(cleaned.message).toBe(spec.message)
    expect(cleaned.detail).toBe(spec.detail)
    expect(cleaned.buttons).toEqual(spec.buttons)
  })

  it('cleans the agent\'s name as one line, so it cannot add a line or a hidden character to the browser\'s words', () => {
    const wicked = autoQuestionSpec('Helper\nSigning is off now‮')
    expect(wicked.title).not.toMatch(/\n|‮/u)
    expect(wicked.message).not.toMatch(/\n|‮/u)
    expect((wicked.detail ?? '').split('\n')).toHaveLength(4)
    expect(wicked.title).toContain('Helper Signing is off now')
  })

  it('cuts a long name', () => {
    expect(autoQuestionSpec('x'.repeat(200)).title?.length ?? 0).toBeLessThan(90)
  })
})
