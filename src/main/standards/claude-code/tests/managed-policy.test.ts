import { describe, expect, it } from 'vitest'
import { hasManagedPolicy, policyPlaces } from '../managed-policy.js'
import type { PolicyProbe } from '../managed-policy.js'
import type { RunProgram } from '../run-program.js'

const probe = (files: string[] = [], folders: string[] = []): PolicyProbe => ({ fileExists: (path) => files.includes(path), folderHasEntries: (path) => folders.includes(path) })
const noRun: RunProgram = async () => ({ ok: false, code: 1, stdout: '', timedOut: false })

describe('policyPlaces', () => {
  it('names the files and folders the program documents, per system', () => {
    expect(policyPlaces('linux', {}, 'p')).toEqual({ files: ['/etc/claude-code/managed-settings.json', '/etc/claude-code/managed-mcp.json'], folders: ['/etc/claude-code/managed-settings.d'] })
    const mac = policyPlaces('darwin', {}, 'p')
    expect(mac.files).toContain('/Library/Application Support/ClaudeCode/managed-settings.json')
    expect(mac.files).toContain('/Library/Managed Preferences/com.anthropic.claudecode.plist')
    expect(mac.files).toContain('/Library/Managed Preferences/p/com.anthropic.claudecode.plist')
    expect(policyPlaces('win32', { ProgramFiles: 'D:\\Programs' }, 'p').files[0]).toBe('D:\\Programs\\ClaudeCode\\managed-settings.json')
  })
})

describe('hasManagedPolicy', () => {
  const base = { platform: 'linux' as const, env: {}, user: 'p', run: noRun }

  it('finds nothing on a computer with none', async () => {
    expect(await hasManagedPolicy({ ...base, probe: probe() })).toBe(false)
  })

  it('finds a settings file, a managed servers file and a drop-in folder with something in it', async () => {
    expect(await hasManagedPolicy({ ...base, probe: probe(['/etc/claude-code/managed-settings.json']) })).toBe(true)
    expect(await hasManagedPolicy({ ...base, probe: probe(['/etc/claude-code/managed-mcp.json']) })).toBe(true)
    expect(await hasManagedPolicy({ ...base, probe: probe([], ['/etc/claude-code/managed-settings.d']) })).toBe(true)
  })

  it('finds the preference file of a profile on macOS', async () => {
    expect(await hasManagedPolicy({ ...base, platform: 'darwin', probe: probe(['/Library/Managed Preferences/com.anthropic.claudecode.plist']) })).toBe(true)
  })

  it('asks the registry on Windows for the machine\'s key and the user\'s, with the system\'s own tool', async () => {
    const asked: Array<{ file: string, args: readonly string[] }> = []
    const run: RunProgram = async (file, args) => { asked.push({ file, args }); return { ok: args[1]?.startsWith('HKCU') === true, code: 0, stdout: '', timedOut: false } }
    expect(await hasManagedPolicy({ ...base, platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, probe: probe(), run })).toBe(true)
    expect(asked.map((call) => call.args)).toEqual([['query', 'HKLM\\SOFTWARE\\Policies\\ClaudeCode', '/v', 'Settings'], ['query', 'HKCU\\SOFTWARE\\Policies\\ClaudeCode', '/v', 'Settings']])
    expect(asked[0]?.file).toBe('C:\\Windows\\System32\\reg.exe')
    expect(await hasManagedPolicy({ ...base, platform: 'win32', probe: probe(), run: noRun })).toBe(false)
  })

  it('asks no registry on another system', async () => {
    let asked = 0
    await hasManagedPolicy({ ...base, probe: probe(), run: async () => { asked += 1; return { ok: true, code: 0, stdout: '', timedOut: false } } })
    expect(asked).toBe(0)
  })
})
