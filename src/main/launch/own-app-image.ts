// Every AppImage sets APPIMAGE and APPDIR for its own process, and whatever it starts inherits them: a link clicked in
// an editor that is an AppImage starts an installed Orivon with the editor's. Plain Node.
import { realpathSync } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'

const APPIMAGE_VARIABLES = ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD']

/**
 * Takes another program's AppImage variables out of `env`, which every later reader and every process started from here
 * sees. They are Orivon's own only when its executable is inside the folder APPDIR names, the mount of its AppImage.
 */
export function dropForeignAppImage (env: NodeJS.ProcessEnv, execPath: string, real: (path: string) => string = realpathSync): void {
  if (env['APPIMAGE'] === undefined && env['APPDIR'] === undefined) return
  const dir = env['APPDIR'] ?? ''
  if (dir !== '') {
    const resolved = (path: string): string => { try { return real(path) } catch { return path } }
    const within = relative(resolved(dir), resolved(execPath))
    if (within !== '' && within !== '..' && !within.startsWith(`..${sep}`) && !isAbsolute(within)) return
  }
  for (const name of APPIMAGE_VARIABLES) delete env[name]
}
