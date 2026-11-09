import { describe, expect, it } from 'vitest'
import { startupProblem } from '../cli-events.js'
import type { CliEvent } from '../cli-events.js'

const TOOLS = new Set(['mcp__orivon__get_time'])
const init = (over: CliEvent = {}): CliEvent => ({ type: 'system', subtype: 'init', apiKeySource: 'none', tools: ['mcp__orivon__get_time'], mcp_servers: [{ name: 'orivon', status: 'connected' }], slash_commands: [], skills: [], claude_code_version: '2.1.296', ...over })
const problem = (over: CliEvent = {}): string | undefined => startupProblem(init(over), TOOLS, '2.1.296')

describe('what the first event of a session must say', () => {
  it('passes the event of a program started as asked: no key, the bridge\'s tools alone, the bridge connected, no command and no skill', () => {
    expect(problem()).toBeUndefined()
  })

  it('refuses a program that lists a slash command or a skill, whatever the flags were, so one that ignores the flag fails closed', () => {
    expect(problem({ slash_commands: ['config'] })).toBe('slash-commands-listed')
    expect(problem({ slash_commands: ['config', 'help', 'model'] })).toBe('slash-commands-listed')
    expect(problem({ skills: ['review'] })).toBe('slash-commands-listed')
    expect(problem({ slash_commands: [''] })).toBe('slash-commands-listed')
  })

  it('refuses an event that does not say it lists none: a field that is missing, null or not a list', () => {
    const { slash_commands: _commands, ...withoutCommands } = init()
    const { skills: _skills, ...withoutSkills } = init()
    expect(startupProblem(withoutCommands, TOOLS, '2.1.296')).toBe('slash-commands-listed')
    expect(startupProblem(withoutSkills, TOOLS, '2.1.296')).toBe('slash-commands-listed')
    for (const value of [null, 'config', {}, 0, false]) {
      expect(problem({ slash_commands: value }), JSON.stringify(value)).toBe('slash-commands-listed')
      expect(problem({ skills: value }), JSON.stringify(value)).toBe('slash-commands-listed')
    }
  })

  it('still refuses what it refused before, each with a word of its own', () => {
    expect(problem({ apiKeySource: 'ANTHROPIC_API_KEY' })).toBe('api-key-behind-login')
    expect(problem({ tools: ['Bash'] })).toBe('tools-not-the-bridges')
    expect(problem({ tools: [] })).toBe('tools-not-the-bridges')
    expect(problem({ mcp_servers: [{ name: 'orivon', status: 'failed' }] })).toBe('bridge-not-connected')
    expect(problem({ mcp_servers: [{ name: 'orivon', status: 'connected' }, { name: 'other', status: 'connected' }] })).toBe('bridge-not-connected')
    expect(problem({ claude_code_version: '2.1.297' })).toBe('program-changed')
  })
})
