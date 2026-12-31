// Whether this copy can replace itself, and how: facts and disk answers in, an answer out.
import type { Ability, InstallKind } from '../auto-update-types.js'
import { packageName } from './names.js'
import { paths, placeOf } from './place.js'
import type { Facts } from './place.js'

export const DEB_FOLDER = '/opt/Orivon'
export const DEB_HELPER = `${DEB_FOLDER}/resources/orivon-install-update`
export const PKEXEC = '/usr/bin/pkexec'

export interface AbilityDisk {
  readonly exists: (path: string) => boolean
  /** Whether a file can be made in this folder: asked by making one, `access` answers wrongly on Windows. */
  readonly canCreateIn: (folder: string) => boolean
  readonly isWritableFile: (path: string) => boolean
}

export interface AbilityInput {
  readonly facts: Facts
  readonly disk: AbilityDisk
  /** Whether dpkg says the program belongs to the `orivon` package. Asked only where it decides. */
  readonly debOwned: () => Promise<boolean>
  /** The folders Windows keeps programs for all users in. */
  readonly programFolders: readonly string[]
}

const no = (reason: Extract<Ability, { ok: false }>['reason'], words: string): Ability => ({ ok: false, reason, words })

const WORDS = {
  store: 'The Microsoft Store updates this copy of Orivon.',
  source: 'This copy runs from its source folder, so it cannot replace itself.',
  managed: 'Your system\'s package manager installed this copy, so update it there.',
  unsupported: 'This copy of Orivon was installed in a way it cannot update by itself.',
  folder: 'The folder Orivon is in cannot be written to.',
  allUsers: 'Orivon was installed for every user of this computer, so only an administrator can update it.',
  translocated: 'Move Orivon to your Applications folder first: macOS is running it from a temporary place.'
} as const

export async function abilityOf ({ facts, disk, debOwned, programFolders }: AbilityInput): Promise<Ability> {
  if (facts.store) return no('store', WORDS.store)
  if (!facts.packaged) return no('source', WORDS.source)
  const path = paths(facts.platform)
  const { target, shape } = placeOf(facts, disk.exists)
  const ok = (kind: InstallKind): Ability => packageName(kind, '0.0.0', facts.arch) === undefined
    ? no('unsupported', WORDS.unsupported)
    : { ok: true, kind, packageName: (version) => packageName(kind, version, facts.arch) as string }

  switch (shape) {
    case 'appimage':
      return disk.isWritableFile(target) && disk.canCreateIn(path.dirname(target)) ? ok('appimage') : no('not-writable', WORDS.folder)
    case 'unpacked':
      return disk.canCreateIn(path.dirname(target)) ? ok('unpacked') : no('not-writable', WORDS.folder)
    case 'mac':
      if (target.includes('/AppTranslocation/')) return no('not-writable', WORDS.translocated)
      return disk.canCreateIn(path.dirname(target)) ? ok('mac') : no('not-writable', WORDS.folder)
    case 'nsis': {
      if (!disk.exists(path.join(target, 'Uninstall Orivon.exe'))) return no('unsupported', WORDS.unsupported)
      const low = target.toLowerCase()
      if (programFolders.some((folder) => folder !== '' && low.startsWith(`${folder.toLowerCase()}\\`))) return no('not-writable', WORDS.allUsers)
      return disk.canCreateIn(target) ? ok('nsis') : no('not-writable', WORDS.folder)
    }
    case 'folder': {
      if (facts.platform !== 'linux') return no('unsupported', WORDS.unsupported)
      if (await debOwned()) return target === DEB_FOLDER && disk.exists(DEB_HELPER) && disk.exists(PKEXEC) ? ok('deb') : no('unsupported', WORDS.unsupported)
      return target.startsWith('/opt/') || target.startsWith('/usr/') ? no('managed', WORDS.managed) : no('unsupported', WORDS.unsupported)
    }
  }
}
