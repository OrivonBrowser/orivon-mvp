// The names pages find coins under (`page` of a Crypto declaration), as this process offers them: the doors of the active Cryptos, checked here before any of them reaches a preload,
// and kept in a file of the profile. A private session is given the file and offers what it says, so its pages find the names they would find in a normal window even where the
// Crypto is kept out. Which Crypto answers a door is read from the registry at each request (`holderOf`), never from the file. Imports nothing of Electron.
import { join } from 'node:path'
import { mkdirSync, readFileSync } from 'node:fs'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { PageDoor, StandardCode } from '../../contracts/index.js'
import { activeFor } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { readPageDoors } from '../../loader/manifest/crypto-members.js'
import { INTEGRATIONS_DIR, PAGE_DOORS_FILE } from '../integrations/stored-file.js'

/** The names core's own preload installers take (`preload/expose-{ethereum,bitcoin,nostr,webln}.ts`): no door of a declaration is offered under one of them. */
export const CORE_DOOR_NAMES: readonly string[] = ['ethereum', 'nostr', 'webln', 'OrivonProviders.BitcoinProvider']

/** The most doors one process offers, and the longest the icons of all of them may be together: the list travels to each page's process on its command line. */
const MAX_DOORS = 8
const MAX_ICON_CHARS = 16_384
const MAX_FILE_CHARS = 262_144
const IMAGE_URL = /^data:image\/(?:png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,[A-Za-z0-9+/=]+$/
const CODE = /^[A-Z][A-Z0-9_]{0,95}$/

export interface HeldDoor {
  readonly door: PageDoor
  /** The declaration's icon as a `data:` URL, or empty when it has none that may be drawn. */
  readonly icon: string
  /** The codes of the Crypto that declared the door. */
  readonly codes: readonly StandardCode[]
}

/** The door of `value`, or undefined when it is not one the manifest reader would take: names, counts and plain text. */
export function checkedDoor (value: unknown): PageDoor | undefined {
  try {
    return readPageDoors({ page: [value] }, 'door')?.[0] as PageDoor | undefined
  } catch {
    return undefined
  }
}

const isCodes = (value: unknown): value is StandardCode[] => Array.isArray(value) && value.length > 0 && value.length <= 16 && value.every((code) => typeof code === 'string' && CODE.test(code))

const iconOf = (value: unknown): string => typeof value === 'string' && value.length <= MAX_ICON_CHARS && IMAGE_URL.test(value) ? value : ''

/** `doors` without a second door of one name, without the names core takes, and with no more icon text than the list may carry. */
function bounded (doors: readonly HeldDoor[], reserved: readonly string[]): HeldDoor[] {
  const taken = new Set(reserved)
  const kept: HeldDoor[] = []
  let icons = 0
  for (const held of doors) {
    if (taken.has(held.door.name) || kept.length >= MAX_DOORS) continue
    taken.add(held.door.name)
    const icon = icons + held.icon.length <= MAX_ICON_CHARS ? held.icon : ''
    icons += icon.length
    kept.push({ ...held, icon })
  }
  return kept
}

/** The row of the Crypto that is active for one of `codes` and declares a door named `name`, with the code it is active for. */
export function holderOf (entries: readonly IntegrationEntry[], name: string, codes: readonly StandardCode[]): { readonly row: IntegrationEntry, readonly code: StandardCode, readonly door: PageDoor } | undefined {
  for (const code of codes) {
    const row = activeFor(entries, 'crypto', code)
    if (row === undefined || row.builtIn || row.principal === undefined || row.declaration?.type !== 'crypto') continue
    const door = row.declaration.page?.find((each) => each.name === name)
    if (door !== undefined) return { row, code, door }
  }
  return undefined
}

/** The doors of the Cryptos active in `entries`, in the registry's order; `iconFor` is the vetted picture of a row, when it was read. */
export function declaredDoors (entries: readonly IntegrationEntry[], iconFor: (id: string) => string | undefined, reserved: readonly string[] = CORE_DOOR_NAMES): HeldDoor[] {
  const found: HeldDoor[] = []
  for (const row of entries) {
    if (row.type !== 'crypto' || row.builtIn || row.declaration?.type !== 'crypto' || activeFor(entries, 'crypto', row.key) !== row) continue
    const { codes, page } = row.declaration
    for (const each of page ?? []) {
      const door = checkedDoor(each)
      if (door !== undefined && isCodes(codes)) found.push({ door, icon: iconOf(iconFor(row.id)), codes })
    }
  }
  return bounded(found, reserved)
}

const fileOf = (userData: string): string => join(userData, INTEGRATIONS_DIR, PAGE_DOORS_FILE)

/** The doors a file of `userData` holds, each checked again; undefined when there is no file a door can be read from. */
export function readDoorFile (userData: string, reserved: readonly string[] = CORE_DOOR_NAMES): HeldDoor[] | undefined {
  try {
    const text = readFileSync(fileOf(userData), 'utf8')
    if (text.length > MAX_FILE_CHARS) return undefined
    const stored = JSON.parse(text) as { version?: unknown, doors?: unknown }
    if (stored.version !== 1 || !Array.isArray(stored.doors)) return undefined
    return bounded(stored.doors.flatMap((entry: unknown): HeldDoor[] => {
      const { door, icon, codes } = (typeof entry === 'object' && entry !== null ? entry : {}) as { door?: unknown, icon?: unknown, codes?: unknown }
      const checked = checkedDoor(door)
      return checked === undefined || !isCodes(codes) ? [] : [{ door: checked, icon: iconOf(icon), codes }]
    }), reserved)
  } catch {
    return undefined
  }
}

export interface DoorBookDeps {
  readonly userData: string
  /** A private session offers the doors it was given and writes none. */
  readonly isPrivate: boolean
  readonly entries: () => readonly IntegrationEntry[]
  /** The vetted pictures of rows, by row id (`../integrations/installed-icons.ts`); absent, doors carry none. */
  readonly icons?: (entries: readonly IntegrationEntry[]) => Promise<ReadonlyMap<string, string>>
  readonly reserved?: readonly string[]
}

export interface DoorBook {
  /** The doors this process offers now. */
  readonly doors: () => readonly HeldDoor[]
  /** Reads the registry again: the doors, then their pictures, and writes what changed. */
  readonly refresh: () => Promise<void>
}

export function createDoorBook (deps: DoorBookDeps): DoorBook {
  const reserved = deps.reserved ?? CORE_DOOR_NAMES
  const given = readDoorFile(deps.userData, reserved)
  if (deps.isPrivate) {
    const doors = given ?? declaredDoors(deps.entries(), () => undefined, reserved)
    return { doors: () => doors, refresh: async () => {} }
  }
  // Pictures kept from the last run draw the first page before the files are read again.
  const icons = new Map<string, string>()
  for (const held of given ?? []) if (held.icon !== '') icons.set(held.door.name, held.icon)
  let written = given === undefined ? undefined : JSON.stringify({ version: 1, doors: given })

  const derived = (): HeldDoor[] => declaredDoors(deps.entries(), () => undefined, reserved).map((held) => ({ ...held, icon: icons.get(held.door.name) ?? '' }))
  let current = derived()

  function write (): void {
    const text = JSON.stringify({ version: 1, doors: current })
    // A profile with no door writes no file, so nothing appears in it until a Crypto declares one.
    if (text === written || (written === undefined && current.length === 0)) return
    try {
      mkdirSync(join(deps.userData, INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
      writeFileAtomic(fileOf(deps.userData), text)
      written = text
    } catch (error) {
      console.warn('[wallet] the names pages find coins under could not be kept:', error)
    }
  }

  return {
    doors: () => current,
    async refresh () {
      current = derived()
      write()
      const entries = deps.entries()
      const holders = current.map((held) => ({ name: held.door.name, holder: holderOf(entries, held.door.name, held.codes) }))
      if (deps.icons === undefined || holders.length === 0) return
      const urls = await deps.icons(entries)
      icons.clear()
      for (const { name, holder } of holders) {
        const url = holder === undefined ? undefined : urls.get(holder.row.id)
        if (url !== undefined) icons.set(name, iconOf(url))
      }
      current = derived()
      write()
    }
  }
}
