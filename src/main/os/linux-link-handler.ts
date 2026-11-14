// The program a Linux desktop hands the links of a scheme to, named as its desktop file names it. Asked with `xdg-mime` run apart from the
// main thread: Electron's own call runs the same tool synchronously and answers an empty string both when no program opens the scheme and
// when the tool could not run, which would let a missing tool pass for nobody.
import { execFile } from 'node:child_process'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { AN_APP_ON_THIS_COMPUTER } from '../integrations/scheme-holder.js'

const execFileAsync = promisify(execFile)
const XDG_TIMEOUT_MS = 3000
/** A desktop file is a few lines; a file past this is read as far as this and no further. */
const MAX_DESKTOP_FILE_BYTES = 64 * 1024
const MAX_NAME_LENGTH = 60
/** A desktop file id: one file name of the applications directories, never a path. */
const DESKTOP_ID = /^[A-Za-z0-9][A-Za-z0-9._+-]*\.desktop$/u

export interface LinuxLinkHost {
  /** Runs a program and gives what it printed; rejects when it is missing, fails or runs out of time. */
  readonly run: (file: string, args: readonly string[]) => Promise<string>
  /** The text of the desktop file with this id, or undefined when no applications directory holds it. */
  readonly readDesktopFile: (id: string) => Promise<string | undefined>
}

/** The `Name` of the Desktop Entry group: the unlocalised one, which a translation or a desktop action's own `Name` never stands in for. */
export function desktopName (text: string): string | undefined {
  let inEntry = false
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (line.startsWith('[')) {
      inEntry = line === '[Desktop Entry]'
      continue
    }
    if (!inEntry || line.startsWith('#')) continue
    const at = line.indexOf('=')
    if (at > 0 && line.slice(0, at).trim() === 'Name') {
      const name = line.slice(at + 1).trim()
      return name === '' ? undefined : name
    }
  }
  return undefined
}

/** A name to show: one line, no control characters, at most `MAX_NAME_LENGTH` characters. */
const shown = (name: string): string => name.replace(/[\u0000-\u001f\u007f-\u009f]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, MAX_NAME_LENGTH).trim()

/**
 * The name of the program `xdg-mime` says opens `scheme`'s links: '' when it says none, an app on this computer when it names a desktop file
 * with no readable name, nothing at all when the browser is that program. Rejects when the tool could not answer.
 */
export async function linuxLinkApp (host: LinuxLinkHost, scheme: string, ownName: string): Promise<string> {
  const id = (await host.run('xdg-mime', ['query', 'default', `x-scheme-handler/${scheme}`])).trim()
  if (id === '') return ''
  const own = ownName.toLowerCase()
  if (own !== '' && id.toLowerCase().includes(own)) return ''
  if (!DESKTOP_ID.test(id)) return AN_APP_ON_THIS_COMPUTER
  const text = await host.readDesktopFile(id).catch(() => undefined)
  const name = text === undefined ? undefined : desktopName(text)
  const words = name === undefined ? '' : shown(name)
  if (words === '') return AN_APP_ON_THIS_COMPUTER
  return own !== '' && words.toLowerCase().includes(own) ? '' : words
}

/** The applications directories of the XDG base directory specification, the user's first; a relative entry is ignored, as the specification says. */
export function desktopFileDirs (env: NodeJS.ProcessEnv, home: string): string[] {
  const data = env['XDG_DATA_HOME']
  const system = env['XDG_DATA_DIRS']
  const roots = [
    data !== undefined && isAbsolute(data) ? data : join(home, '.local', 'share'),
    ...(system === undefined || system === '' ? ['/usr/local/share', '/usr/share'] : system.split(':').filter((dir) => isAbsolute(dir)))
  ]
  return roots.map((root) => join(root, 'applications'))
}

/** The text of the first file called `id` in `dirs`, read to `MAX_DESKTOP_FILE_BYTES` at most; undefined when none holds it. */
export async function readDesktopFile (dirs: readonly string[], id: string): Promise<string | undefined> {
  for (const dir of dirs) {
    try {
      const file = await open(join(dir, id), 'r')
      try {
        const buffer = Buffer.alloc(MAX_DESKTOP_FILE_BYTES)
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
        return buffer.subarray(0, bytesRead).toString('utf8')
      } finally {
        await file.close()
      }
    } catch {
      continue
    }
  }
  return undefined
}

/** The host over this computer: the real tool and the real directories, read when asked. */
export const realLinuxLinkHost = (): LinuxLinkHost => ({
  run: async (file, args) => (await execFileAsync(file, [...args], { timeout: XDG_TIMEOUT_MS, maxBuffer: 64 * 1024 })).stdout,
  readDesktopFile: async (id) => await readDesktopFile(desktopFileDirs(process.env, homedir()), id)
})
