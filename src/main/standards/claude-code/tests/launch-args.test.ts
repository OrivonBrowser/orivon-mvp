import { describe, expect, it } from 'vitest'
import { bridgeConfigText, instructionsText, launchArguments } from '../launch-args.js'
import { DEFAULT_INSTRUCTIONS } from '../limits.js'

const launch = { model: 'sonnet', instructionsPath: '/run/instructions.txt', bridgeConfigPath: '/run/bridge.json', toolNames: ['get_time', 'search'] }

describe('launchArguments', () => {
  it('is exactly the flags of the design, in order', () => {
    expect(launchArguments(launch)).toEqual([
      '-p',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--model', 'sonnet',
      '--system-prompt-file', '/run/instructions.txt',
      '--tools', '',
      '--setting-sources', '',
      '--strict-mcp-config',
      '--mcp-config', '/run/bridge.json',
      '--restricted',
      '--permission-mode', 'dontAsk',
      '--no-session-persistence',
      '--disable-slash-commands',
      '--allowedTools', 'mcp__orivon__get_time,mcp__orivon__search'
    ])
  })

  it('always carries the flags that switch the program\'s own tools, settings, memory and other servers off', () => {
    const args = launchArguments({ ...launch, toolNames: [] })
    const after = (flag: string): string | undefined => args[args.indexOf(flag) + 1]
    expect(after('--tools')).toBe('')
    expect(after('--setting-sources')).toBe('')
    expect(args).toContain('--strict-mcp-config')
    expect(args).toContain('--restricted')
    expect(after('--permission-mode')).toBe('dontAsk')
    expect(args).toContain('--no-session-persistence')
    expect(args, 'no slash command or skill of the program can be run').toContain('--disable-slash-commands')
    expect(after('--output-format')).toBe('stream-json')
    expect(after('--input-format')).toBe('stream-json')
  })

  it('allows no tool when none is offered, and names only the bridge\'s tools when some are', () => {
    expect(launchArguments({ ...launch, toolNames: [] })).not.toContain('--allowedTools')
    const args = launchArguments(launch)
    expect(args[args.indexOf('--allowedTools') + 1]?.split(',').every((name) => name.startsWith('mcp__orivon__'))).toBe(true)
  })

  it('never uses a flag that would change who pays or what the program reads', () => {
    const args = launchArguments(launch)
    for (const flag of ['--bare', '--dangerously-skip-permissions', '--settings', '--add-dir', '--plugin-dir', '--resume', '--continue', '--append-system-prompt', '--api-key', '--allow-dangerously-skip-permissions']) expect(args).not.toContain(flag)
  })

  it('names a file for the caller\'s instructions and never puts them in the command line, which every user of the computer can read', () => {
    const args = launchArguments(launch)
    expect(args[args.indexOf('--system-prompt-file') + 1]).toBe('/run/instructions.txt')
    expect(args).not.toContain('--system-prompt')
    expect(args.some((arg) => arg.startsWith('--system-prompt') && arg !== '--system-prompt-file')).toBe(false)
  })

  it('writes the caller\'s instructions in place of the program\'s own, and a fixed line when there are none', () => {
    expect(instructionsText('Be brief.')).toBe('Be brief.')
    expect(instructionsText(undefined)).toBe(DEFAULT_INSTRUCTIONS)
    expect(instructionsText('')).toBe(DEFAULT_INSTRUCTIONS)
  })

  it('keeps the bearer token out of the command line: the flags name a file', () => {
    expect(launchArguments(launch).join(' ')).not.toMatch(/Bearer|http:/)
  })
})

describe('bridgeConfigText', () => {
  it('names the bridge as the one server, over HTTP, with the token as a bearer header', () => {
    expect(JSON.parse(bridgeConfigText('http://127.0.0.1:4000/mcp', 'tok'))).toEqual({ mcpServers: { orivon: { type: 'http', url: 'http://127.0.0.1:4000/mcp', headers: { Authorization: 'Bearer tok' } } } })
  })
})
