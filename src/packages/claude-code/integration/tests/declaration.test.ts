import { describe, expect, it } from 'vitest'
import { parseManifest } from '../../../../loader/manifest/manifest.js'
import { CLAUDE_CODE_DECLARATION, claudeCodeManifest, PROGRAM } from '../declaration.js'

const session = PROGRAM.commands['session'] as readonly string[]
const after = (flag: string): string | undefined => session[session.indexOf(flag) + 1]

describe('the command of a session', () => {
  it('is exactly the fixed flags, with no model, no effort and no instructions on the command line, which every user of the computer can read', () => {
    expect(session).toEqual([
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--restricted', '--permission-mode', 'dontAsk',
      '--no-session-persistence', '--disable-slash-commands', '--allowedTools', 'mcp__orivon'
    ])
  })

  it('switches the program\'s own tools, settings, memory and other servers off, and names no server of its own on the line', () => {
    expect(after('--tools')).toBe('')
    expect(after('--setting-sources')).toBe('')
    for (const flag of ['--strict-mcp-config', '--restricted', '--no-session-persistence', '--disable-slash-commands']) expect(session).toContain(flag)
    expect(after('--permission-mode')).toBe('dontAsk')
    for (const never of ['--mcp-config', '--model', '--effort', '--system-prompt', '--dangerously-skip-permissions', '--add-dir', '--continue', '--resume', '--settings', '--bare']) expect(session).not.toContain(never)
  })

  it('never names a flag that would change who pays or what the program reads, in any of its commands', () => {
    const every = Object.values(PROGRAM.commands).flat()
    for (const flag of ['--bare', '--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--settings', '--add-dir', '--plugin-dir', '--resume', '--continue', '--append-system-prompt', '--api-key']) expect(every).not.toContain(flag)
  })

  it('has two commands besides, which ask its version and its login and nothing else', () => {
    expect(Object.keys(PROGRAM.commands).sort()).toEqual(['login', 'session', 'version'])
    expect(PROGRAM.commands['version']).toEqual(['--version'])
    expect(PROGRAM.commands['login']).toEqual(['auth', 'status', '--json'])
  })
})

describe('the environment and the places of the program', () => {
  it('adds no environment name to the browser\'s own list, so no key, token, provider switch or base address reaches it', () => {
    expect(PROGRAM).not.toHaveProperty('env')
  })

  it('is looked for by its name alone, never a path, and refused while a managed policy stands on any system', () => {
    expect(PROGRAM.file).toBe('claude')
    for (const place of PROGRAM.places ?? []) expect(place).toMatch(/^(\/|~\/)/)
    for (const word of ['/etc/claude-code/', '/Library/Application Support/ClaudeCode/', '/Library/Managed Preferences/', 'C:/Program Files/ClaudeCode/', 'HKLM\\', 'HKCU\\']) expect((PROGRAM.refuseWhile ?? []).some((path) => path.startsWith(word)), word).toBe(true)
  })
})

describe('the managed policies that refuse the program', () => {
  it('are every file, folder and registry key the program documents', () => {
    for (const place of [
      '/etc/claude-code/managed-settings.json', '/etc/claude-code/managed-mcp.json', '/etc/claude-code/managed-settings.d',
      '/Library/Application Support/ClaudeCode/managed-settings.json', '/Library/Application Support/ClaudeCode/managed-mcp.json',
      '/Library/Application Support/ClaudeCode/managed-settings.d', '/Library/Managed Preferences/com.anthropic.claudecode.plist', '/Library/Managed Preferences/{user}/com.anthropic.claudecode.plist',
      'C:/Program Files/ClaudeCode/managed-settings.json', 'C:/Program Files/ClaudeCode/managed-mcp.json', 'C:/Program Files/ClaudeCode/managed-settings.d',
      'HKLM\\SOFTWARE\\Policies\\ClaudeCode', 'HKCU\\SOFTWARE\\Policies\\ClaudeCode'
    ]) expect(PROGRAM.refuseWhile, place).toContain(place)
  })
})

describe('the manifest', () => {
  it('is read by the browser with its program as written, and declares one network node that answers LLM_0_1 and no network', () => {
    const read = parseManifest(claudeCodeManifest(['claude-code.html', 'claude.png', 'claude-code.js', 'gui.html', 'gui.js']))
    expect(read.ok ? '' : read.reason).toBe('')
    if (!read.ok) return
    expect(read.manifest.integrations).toEqual([CLAUDE_CODE_DECLARATION])
    expect(read.manifest.package).toMatchObject({ gui: 'gui.html', guiHost: 'claude-code' })
    expect(CLAUDE_CODE_DECLARATION.capabilities).not.toHaveProperty('net')
    expect(CLAUDE_CODE_DECLARATION.codes).toEqual(['LLM_0_1'])
  })
})
