// Whether something the declaration names stands on this computer, in which case the program is not started (`refuseWhile`). A file or folder that
// is there, or on Windows a registry key. It can only narrow: nothing here lets a program start that would not.
import { execFile } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { win32 } from 'node:path'
import { expandHome } from './find-program.js'
import { REGISTRY_TIMEOUT_MS } from './limits.js'

const REGISTRY_KEY = /^(HKLM|HKCU|HKEY_LOCAL_MACHINE|HKEY_CURRENT_USER)\\/i

export interface RefuseDeps {
  readonly platform: NodeJS.Platform
  readonly env: NodeJS.ProcessEnv
  readonly home: string
  /** Whether something is at a path; a link counts, wherever it leads. */
  readonly present?: (path: string) => boolean
  readonly hasKey?: (key: string) => Promise<boolean>
}

const onDisk = (path: string): boolean => {
  try {
    lstatSync(path)
    return true
  } catch (error) {
    // Anything but "it is not there" (a folder that may not be read) refuses too: the narrow answer.
    return (error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR'
  }
}

async function inRegistry (env: NodeJS.ProcessEnv, key: string): Promise<boolean> {
  const root = env['SystemRoot'] ?? 'C:\\Windows'
  return await new Promise<boolean>((resolve) => {
    execFile(win32.join(root, 'System32', 'reg.exe'), ['query', key], { env: { SystemRoot: root }, timeout: REGISTRY_TIMEOUT_MS, windowsHide: true }, (error) => {
      // reg.exe ends 1 when the key is absent; any other failure refuses, as a folder that may not be read does.
      resolve(error === null || error.code !== 1)
    })
  })
}

export async function refusedHere (entries: readonly string[], deps: RefuseDeps): Promise<boolean> {
  for (const entry of entries) {
    if (REGISTRY_KEY.test(entry)) {
      if (deps.platform === 'win32' && await (deps.hasKey ?? (async (key) => await inRegistry(deps.env, key)))(entry)) return true
    } else if ((deps.present ?? onDisk)(expandHome(entry, deps.home, deps.platform))) {
      return true
    }
  }
  return false
}
