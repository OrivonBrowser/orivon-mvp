import { describe, expect, it } from 'vitest'
import { AGENT_MODES } from '../../../../contracts/index.js'
import { MODE_WORDS } from '../../../../standards/agent-modes.js'
import { PANEL_PAGE } from '../pages.js'
import { emptyLine } from '../panel-words.js'

const MANUAL = 'Write a message. The agent asks the AI model you connected and answers here. It uses only what you allowed it, and asks you before it writes, spends or acts as you.'

describe('what the empty conversation of the panel says the agent does', () => {
  it('keeps the sentence of Manual as it always was, and opens the page with it', () => {
    expect(emptyLine('manual')).toBe(MANUAL)
    expect(PANEL_PAGE).toContain(`<p id="empty" class="hint">${MANUAL}</p>`)
  })

  it.each(AGENT_MODES.filter((mode) => mode !== 'manual'))('says %s in the browser\'s own words and not that the agent asks before it writes', (mode) => {
    const line = emptyLine(mode)
    expect(line.startsWith('Write a message. The agent asks the AI model you connected and answers here. It uses only what you allowed it.')).toBe(true)
    expect(line).toContain(`Mode: ${MODE_WORDS[mode].label}. ${MODE_WORDS[mode].line}`)
    expect(line).not.toContain('asks you before it writes')
  })

  it('says a different thing in each of the four modes', () => {
    expect(new Set(AGENT_MODES.map(emptyLine)).size).toBe(AGENT_MODES.length)
  })
})
