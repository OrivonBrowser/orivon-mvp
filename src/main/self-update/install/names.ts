// The package of a release that replaces a copy, and whether a version is newer. Pure.
import { compareVersions, parseVersion } from '../github-release-version.js'
import type { InstallKind } from '../auto-update-types.js'

/** The file name electron-builder gives the package of `kind` (`electron-builder.yml` holds the patterns, a test holds the two together), or undefined where none is built for `arch`. */
export function packageName (kind: InstallKind, version: string, arch: string): string | undefined {
  if (kind === 'mac') return arch === 'arm64' || arch === 'x64' ? `Orivon-${version}-${arch}.dmg` : undefined
  if (arch !== 'x64') return undefined
  switch (kind) {
    case 'appimage':
    case 'unpacked': return `Orivon-${version}-x86_64.AppImage`
    case 'deb': return `orivon_${version}_amd64.deb`
    case 'nsis': return `Orivon-Setup-${version}-x64.exe`
  }
}

/** True when `version` is newer than `running`; false when either cannot be read. */
export function isNewer (version: string, running: string): boolean {
  const a = parseVersion(version)
  const b = parseVersion(running)
  return a !== null && b !== null && compareVersions(a, b) > 0
}
