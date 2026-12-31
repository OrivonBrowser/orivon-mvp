// Where this copy is installed and in which shape, from facts alone. Pure.
import { posix, win32 } from 'node:path'

export interface Facts {
  readonly platform: NodeJS.Platform
  readonly arch: string
  readonly packaged: boolean
  readonly store: boolean
  readonly execPath: string
  /** The AppImage's own path, set inside one. */
  readonly appImage: string | undefined
}

export type Shape = 'appimage' | 'unpacked' | 'mac' | 'nsis' | 'folder'

export interface Place {
  /** What is replaced: the AppImage file, the unpacked folder, the `.app` bundle, else the program's folder. It also tells one install from another that shares the data folder. */
  readonly target: string
  /** `folder` is a program folder that the package manager or nobody owns (a .deb is told apart by asking dpkg). */
  readonly shape: Shape
}

export const paths = (platform: NodeJS.Platform): typeof posix => platform === 'win32' ? win32 : posix

/** The `.app` folder above the executable of a macOS copy, or undefined when `execPath` is not inside one. */
export function bundleOf (execPath: string): string | undefined {
  const bundle = posix.dirname(posix.dirname(posix.dirname(execPath)))
  return bundle.endsWith('.app') ? bundle : undefined
}

export function placeOf (facts: Facts, exists: (path: string) => boolean): Place {
  const path = paths(facts.platform)
  const folder = path.dirname(facts.execPath)
  if (facts.platform === 'linux') {
    if (facts.appImage !== undefined && facts.appImage !== '') return { target: facts.appImage, shape: 'appimage' }
    return { target: folder, shape: exists(path.join(folder, 'AppRun')) ? 'unpacked' : 'folder' }
  }
  if (facts.platform === 'darwin') {
    const bundle = bundleOf(facts.execPath)
    return bundle === undefined ? { target: folder, shape: 'folder' } : { target: bundle, shape: 'mac' }
  }
  return { target: folder, shape: facts.platform === 'win32' ? 'nsis' : 'folder' }
}

/** The hidden name beside what is replaced, where the new copy waits and the old one is set aside. */
export function beside (platform: NodeJS.Platform, target: string, suffix: string): string {
  const path = paths(platform)
  return path.join(path.dirname(target), `.${path.basename(target)}.${suffix}`)
}
