import { describe, expect, it } from 'vitest'
import { noticeOf } from '../agent-notices.js'
import type { AgentState } from '../agent-page.js'

const ready: AgentState = { kind: 'ready', page: { principal: 'integration:https://a.example#helper', origin: 'https://a.example', declarationId: 'helper', name: 'Helper', site: 'a.example', builtIn: false, url: 'https://a.example/panel.html' } }

describe('what the AI agent entry says when it has no page', () => {
  it('says plainly that no agent is in use and points to Integrations, AI agent, and offering the one that comes with Orivon', () => {
    const notice = noticeOf({ kind: 'none' })
    expect(notice.text).toContain('No AI agent is in use')
    expect(notice.text).toContain('Integrations, AI agent')
    expect(notice.text).toContain('the one that comes with Orivon')
    expect(notice.link).toEqual({ label: 'Open Integrations, AI agent', goes: 'integrations' })
  })

  it('says in a private window that no agent is allowed there and that a normal window is where to allow one, with no link', () => {
    const notice = noticeOf({ kind: 'none', privateWindow: true })
    expect(notice.text).toContain('No AI agent is allowed in private windows')
    expect(notice.text).toContain('In a normal window')
    expect(notice.link).toBeUndefined()
  })

  it('says AI agents are off, names the agent and points to Settings', () => {
    const notice = noticeOf({ kind: 'off', name: 'Helper' })
    expect(notice.text).toContain('Helper')
    expect(notice.text).toContain('AI agents are off')
    expect(notice.link?.goes).toBe('settings')
  })

  it('says an agent that cannot be opened cannot be opened, and where to look', () => {
    const notice = noticeOf({ kind: 'unavailable', name: 'Helper' })
    expect(notice.text).toContain('Helper cannot be opened')
    expect(notice.link?.goes).toBe('integrations')
  })

  it('says it is starting while the host comes up, with nothing to press', () => {
    expect(noticeOf(ready, 'starting')).toEqual({ text: 'Starting Helper...' })
    expect(noticeOf(ready)).toEqual({ text: 'Starting Helper...' })
  })

  it('says after a Stop that what it was doing has ended and that it starts fresh, with a way to start it', () => {
    const notice = noticeOf(ready, 'stopped')
    expect(notice.text).toContain('was stopped')
    expect(notice.text).toContain('starts again, fresh')
    expect(notice.link).toEqual({ label: 'Start it again', goes: 'start' })
  })

  it('says after its data was deleted that what it kept is gone and that it starts fresh, with a way to start it', () => {
    const notice = noticeOf(ready, 'cleared')
    expect(notice.text).toBe('What Helper kept was deleted, and what it was doing has ended. It starts again, fresh, when you open it.')
    expect(notice.link).toEqual({ label: 'Start it again', goes: 'start' })
  })

  it('says when its panel stopped working, and when its host did not start, with the reason', () => {
    expect(noticeOf(ready, 'gone').text).toBe('The panel of Helper stopped working.')
    const refused = noticeOf(ready, { refused: 'It is not allowed in private windows.' })
    expect(refused.text).toBe('Helper did not start. It is not allowed in private windows.')
    expect(refused.link?.goes).toBe('start')
  })
})
