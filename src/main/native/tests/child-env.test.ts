import { describe, expect, it } from 'vitest'
import { allowedNames, childEnvironment } from '../child-env.js'

const ambient: NodeJS.ProcessEnv = {
  HOME: '/home/p', USER: 'p', LOGNAME: 'p', PATH: '/usr/bin', LANG: 'en_US.UTF-8', TMPDIR: '/tmp', HTTPS_PROXY: 'http://proxy:3128', XDG_CONFIG_HOME: '/home/p/.config',
  ANTHROPIC_API_KEY: 'sk-ant-key', ANTHROPIC_AUTH_TOKEN: 'token', ANTHROPIC_BASE_URL: 'https://gateway.test', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', CLAUDE_CONFIG_DIR: '/elsewhere',
  CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', AWS_ACCESS_KEY_ID: 'AKIA', AWS_SECRET_ACCESS_KEY: 'secret', GOOGLE_APPLICATION_CREDENTIALS: '/key.json', OPENAI_API_KEY: 'sk-openai',
  NODE_OPTIONS: '--require /evil.js', LD_PRELOAD: '/evil.so', DYLD_INSERT_LIBRARIES: '/evil.dylib', ELECTRON_RUN_AS_NODE: '1', SSH_AUTH_SOCK: '/agent', GITHUB_TOKEN: 'ghp'
}

describe('the environment a program is started with', () => {
  it('passes the listed names and no other, on Linux', () => {
    expect(childEnvironment(ambient, 'linux')).toEqual({ HOME: '/home/p', USER: 'p', LOGNAME: 'p', PATH: '/usr/bin', LANG: 'en_US.UTF-8', TMPDIR: '/tmp', HTTPS_PROXY: 'http://proxy:3128', XDG_CONFIG_HOME: '/home/p/.config' })
  })

  it('never passes a key, a token, a provider switch, a base address or a configuration folder', () => {
    const passed = Object.keys(childEnvironment(ambient, 'linux'))
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'AWS_ACCESS_KEY_ID']) expect(passed).not.toContain(name)
  })

  it('names no variable of Claude or Anthropic in any list, whatever the system', () => {
    for (const platform of ['linux', 'darwin', 'win32'] as const) {
      for (const name of allowedNames(platform)) expect(name, `${name} on ${platform}`).not.toMatch(/^(ANTHROPIC|CLAUDE|AWS|GOOGLE|OPENAI|AZURE|NODE_OPTIONS|LD_|DYLD_|ELECTRON)/i)
    }
  })

  it('leaves out an empty value and one with a NUL', () => {
    expect(childEnvironment({ HOME: '', PATH: '/bin\0/evil', LANG: 'C' }, 'linux')).toEqual({ LANG: 'C' })
  })

  it('compares names without case on Windows and keeps the case they were written in', () => {
    const windows = childEnvironment({ Path: 'C:\\Windows', SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\p', ANTHROPIC_API_KEY: 'key', Anthropic_Auth_Token: 'token', ComSpec: 'cmd.exe' }, 'win32')
    expect(windows).toEqual({ Path: 'C:\\Windows', SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\p', ComSpec: 'cmd.exe' })
  })

  it('does not match a name that differs in case on a system where case counts', () => {
    expect(childEnvironment({ path: '/bin', Home: '/h', HOME: '/home/p' }, 'linux')).toEqual({ HOME: '/home/p' })
  })

  it('adds the encoding variable the system keeps on macOS and nowhere else', () => {
    expect(childEnvironment({ __CF_USER_TEXT_ENCODING: '0x1F5:0:0', HOME: '/Users/p' }, 'darwin')).toEqual({ __CF_USER_TEXT_ENCODING: '0x1F5:0:0', HOME: '/Users/p' })
    expect(childEnvironment({ __CF_USER_TEXT_ENCODING: '0x1F5:0:0' }, 'linux')).toEqual({})
  })
})
