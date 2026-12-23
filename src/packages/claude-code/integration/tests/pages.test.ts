import { describe, expect, it } from 'vitest'
import { CLAUDE_CODE_GUI_PAGE } from '../pages.js'

describe('what the page of the package says of where a question goes', () => {
  it('names who receives it, and says that no tunnel carries it, the check of the sign-in included', () => {
    expect(CLAUDE_CODE_GUI_PAGE).toContain('is sent to Anthropic')
    expect(CLAUDE_CODE_GUI_PAGE).toContain('never through your tunnel, so a site you tunnel gets no answer from it')
    expect(CLAUDE_CODE_GUI_PAGE).toContain('Opening this page starts it to check your sign-in')
  })
})
