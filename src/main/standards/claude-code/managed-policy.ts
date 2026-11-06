// Whether this computer holds a managed policy for Claude Code: settings an organisation put in a place the program reads even when it is told
// to read no settings of the person's own. Orivon does not run the program under one. What can be seen from here is checked: the files and folders
// the program documents on each system, the preference file of a profile on macOS, and the registry keys on Windows. Server-managed settings
// arrive only with a Team or Enterprise sign-in, which the login check refuses.
import { existsSync, readdirSync } from 'node:fs'
import { join, win32 } from 'node:path'
import { PREFLIGHT_TIMEOUT_MS } from './limits.js'
import type { RunProgram } from './run-program.js'

export const POLICY_WORDS = 'This computer has a managed policy for Claude Code (settings an organisation set). Orivon does not use Claude Code under a policy.'

export interface PolicyProbe {
  fileExists (path: string): boolean
  /** Whether the folder holds at least one entry. */
  folderHasEntries (path: string): boolean
}

export const diskProbe: PolicyProbe = {
  fileExists: (path) => existsSync(path),
  folderHasEntries: (path) => {
    try {
      return readdirSync(path).length > 0
    } catch {
      return false
    }
  }
}

const DOCUMENTED = ['managed-settings.json', 'managed-mcp.json']

/** The files and folders to look in on `platform`. */
export function policyPlaces (platform: NodeJS.Platform, env: NodeJS.ProcessEnv, user: string): { files: string[], folders: string[] } {
  if (platform === 'win32') {
    const root = win32.join(env['ProgramFiles'] ?? 'C:\\Program Files', 'ClaudeCode')
    return { files: DOCUMENTED.map((name) => win32.join(root, name)), folders: [win32.join(root, 'managed-settings.d')] }
  }
  if (platform === 'darwin') {
    const root = '/Library/Application Support/ClaudeCode'
    const preferences = '/Library/Managed Preferences'
    return {
      files: [...DOCUMENTED.map((name) => join(root, name)), join(preferences, 'com.anthropic.claudecode.plist'), ...(user === '' ? [] : [join(preferences, user, 'com.anthropic.claudecode.plist')])],
      folders: [join(root, 'managed-settings.d')]
    }
  }
  const root = '/etc/claude-code'
  return { files: DOCUMENTED.map((name) => join(root, name)), folders: [join(root, 'managed-settings.d')] }
}

export interface PolicyDeps {
  readonly platform: NodeJS.Platform
  readonly env: NodeJS.ProcessEnv
  readonly user: string
  readonly probe: PolicyProbe
  readonly run: RunProgram
}

/** The registry keys a policy is written to on Windows: the machine's and the user's. */
const REGISTRY_KEYS = ['HKLM\\SOFTWARE\\Policies\\ClaudeCode', 'HKCU\\SOFTWARE\\Policies\\ClaudeCode']

async function registryHoldsSettings (deps: PolicyDeps): Promise<boolean> {
  const root = deps.env['SystemRoot'] ?? 'C:\\Windows'
  const tool = win32.join(root, 'System32', 'reg.exe')
  for (const key of REGISTRY_KEYS) {
    const said = await deps.run(tool, ['query', key, '/v', 'Settings'], { env: { SystemRoot: root }, timeoutMs: PREFLIGHT_TIMEOUT_MS })
    if (said.ok) return true
  }
  return false
}

/** Whether a managed policy for Claude Code stands on this computer, as far as it can be seen. */
export async function hasManagedPolicy (deps: PolicyDeps): Promise<boolean> {
  const { files, folders } = policyPlaces(deps.platform, deps.env, deps.user)
  if (files.some((path) => deps.probe.fileExists(path)) || folders.some((path) => deps.probe.folderHasEntries(path))) return true
  return deps.platform === 'win32' && await registryHoldsSettings(deps)
}
