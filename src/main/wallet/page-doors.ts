// The names pages find coins under (`page` of a Crypto declaration), as this process offers them: the doors of the active Cryptos, checked here before any of them reaches a preload,
// and kept in a file of the profile. A private session is given the file and offers what it says, so its pages find the names they would find in a normal window even where the
// Crypto is kept out. Which Crypto answers a door is read from the registry at each request (`holderOf`), never from the file. Imports nothing of Electron.
import { join } from 'node:path'
import { mkdirSync, readFileSync } from 'node:fs'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { Integration, PageDoor, StandardCode } from '../../contracts/index.js'
import { activeFor } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { readPageDoors } from '../../loader/manifest/crypto-members.js'
import type { DrawnDoor } from '../shell/page-doors-list.js'
import { INTEGRATIONS_DIR, PAGE_DOORS_FILE } from '../integrations/stored-file.js'

/**
 * The most doors one process offers, and the most bytes they are written in together, pictures counted: the list is an argument of every tab's process, a third longer there, and Windows takes
 * 32,767 characters for a whole command line. Past it no tab would start, the page a Crypto is removed on among them.
 */
const MAX_DOORS = 8
const MAX_DRAWN_BYTES = 12_000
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

/** The door of `value` for a Crypto of `codes`, or undefined when it is not one the manifest reader would take: names, counts and plain text. */
export function checkedDoor (value: unknown, codes: readonly StandardCode[]): PageDoor | undefined {
  try {
    return readPageDoors({ page: [value] }, 'door', codes)?.[0] as PageDoor | undefined
  } catch {
    return undefined
  }
}

const isCodes = (value: unknown): value is StandardCode[] => Array.isArray(value) && value.length > 0 && value.length <= 16 && value.every((code) => typeof code === 'string' && CODE.test(code))

const iconOf = (value: unknown): string => typeof value === 'string' && value.length <= MAX_DRAWN_BYTES && IMAGE_URL.test(value) ? value : ''

/** A plain coin, for a door whose Crypto declares no picture or one that may not be drawn: a page that lists providers is always given a picture (EIP-6963). */
const PLAIN_ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA5NiA5NiI+PGNpcmNsZSBjeD0iNDgiIGN5PSI0OCIgcj0iNDAiIGZpbGw9IiM4YThmOTgiLz48Y2lyY2xlIGN4PSI0OCIgY3k9IjQ4IiByPSIyOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmIiBzdHJva2Utd2lkdGg9IjQiLz48L3N2Zz4='

/** What a preload draws of a door, member by member, so nothing else of the declaration reaches a page's process. */
export function drawnDoor ({ door, icon }: HeldDoor): DrawnDoor {
  const { name, title, methods, constants, events, failure, announce, declined, absent } = door
  return {
    name,
    title,
    icon: icon === '' ? PLAIN_ICON : icon,
    methods,
    ...(constants === undefined ? {} : { constants }),
    ...(events === undefined ? {} : { events }),
    failure,
    ...(announce === undefined ? {} : { announce }),
    declined: { code: declined.code },
    absent: { code: absent.code }
  }
}

const fits = (doors: readonly HeldDoor[]): boolean => doors.length <= MAX_DOORS && Buffer.byteLength(JSON.stringify(doors.map(drawnDoor))) <= MAX_DRAWN_BYTES

/** `doors` without a second door of one name, and with no more than the list may carry: a picture is given up before a door is. */
function bounded (doors: readonly HeldDoor[]): HeldDoor[] {
  let kept: HeldDoor[] = []
  for (const held of doors) {
    const next = [...kept, { ...held, icon: '' }]
    if (!kept.some((each) => each.door.name === held.door.name) && fits(next)) kept = next
  }
  for (const [at, { door }] of kept.entries()) {
    const icon = doors.find((each) => each.door.name === door.name)?.icon ?? ''
    const next = kept.map((each, index) => index === at ? { ...each, icon } : each)
    if (fits(next)) kept = next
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
export function declaredDoors (entries: readonly IntegrationEntry[], iconFor: (id: string) => string | undefined): HeldDoor[] {
  const found: HeldDoor[] = []
  for (const row of entries) {
    if (row.type !== 'crypto' || row.builtIn || row.declaration?.type !== 'crypto' || activeFor(entries, 'crypto', row.key) !== row) continue
    const { codes, page } = row.declaration
    for (const each of page ?? []) {
      const door = isCodes(codes) ? checkedDoor(each, codes) : undefined
      if (door !== undefined) found.push({ door, icon: iconOf(iconFor(row.id)), codes })
    }
  }
  return bounded(found)
}

/** The doors of the Cryptos among `declarations`, with the pictures read of them: what a profile that holds them all would offer. */
function doorsOfDeclarations (declarations: readonly Integration[], pictures: ReadonlyMap<string, string>): HeldDoor[] {
  return bounded(declarations.flatMap((each): HeldDoor[] => {
    if (each.type !== 'crypto' || !isCodes(each.codes)) return []
    return (each.page ?? []).flatMap((page): HeldDoor[] => {
      const door = checkedDoor(page, each.codes)
      return door === undefined ? [] : [{ door, icon: iconOf(pictures.get(each.id)), codes: each.codes }]
    })
  }))
}

const fileOf = (userData: string): string => join(userData, INTEGRATIONS_DIR, PAGE_DOORS_FILE)

/** The doors a file of `userData` holds, each checked again; undefined when there is no file a door can be read from. */
export function readDoorFile (userData: string): HeldDoor[] | undefined {
  try {
    const text = readFileSync(fileOf(userData), 'utf8')
    if (text.length > MAX_FILE_CHARS) return undefined
    const stored = JSON.parse(text) as { version?: unknown, doors?: unknown }
    if (stored.version !== 1 || !Array.isArray(stored.doors)) return undefined
    return bounded(stored.doors.flatMap((entry: unknown): HeldDoor[] => {
      const { door, icon, codes } = (typeof entry === 'object' && entry !== null ? entry : {}) as { door?: unknown, icon?: unknown, codes?: unknown }
      const checked = isCodes(codes) ? checkedDoor(door, codes) : undefined
      return checked === undefined || !isCodes(codes) ? [] : [{ door: checked, icon: iconOf(icon), codes }]
    }))
  } catch {
    return undefined
  }
}

export interface DoorBookDeps {
  readonly userData: string
  /** A private session offers the doors it was given and writes none. */
  readonly isPrivate: boolean
  readonly entries: () => readonly IntegrationEntry[]
  /** The declarations of the packages this build carries, which a private session with no profile behind it offers the doors of: a first normal window would hold them. */
  readonly carried?: () => readonly Integration[]
  /** Reads the picture a declaration of those packages is drawn with once it is installed; undefined while the install has not started. */
  readonly carriedIcons?: () => ((declaration: Integration) => Promise<string | undefined>) | undefined
  /** The vetted pictures of rows, by row id (`../integrations/installed-icons.ts`); absent, doors carry none. */
  readonly icons?: (entries: readonly IntegrationEntry[]) => Promise<ReadonlyMap<string, string>>
}

export interface DoorBook {
  /** The doors this process offers now. */
  readonly doors: () => readonly HeldDoor[]
  /** Reads the registry again: the doors, then their pictures, and writes what changed. */
  readonly refresh: () => Promise<void>
}

export function createDoorBook (deps: DoorBookDeps): DoorBook {
  const given = readDoorFile(deps.userData)
  if (deps.isPrivate) {
    if (given !== undefined) return { doors: () => given, refresh: async () => {} }
    const pictures = new Map<string, string>()
    let reading = false
    /** Reads the pictures once, when the install is there to read them: like a first normal window's, they arrive after the first page. */
    function readPictures (declarations: readonly Integration[]): void {
      const iconFor = deps.carriedIcons?.()
      if (reading || iconFor === undefined) return
      reading = true
      for (const each of declarations.filter((one) => one.type === 'crypto' && one.page !== undefined)) {
        iconFor(each).then((url) => { if (url !== undefined) pictures.set(each.id, url) }).catch((error: unknown) => { console.warn(`[wallet] the picture of ${each.id} could not be read:`, error) })
      }
    }
    return {
      doors: () => {
        const declarations = deps.carried?.() ?? []
        readPictures(declarations)
        return doorsOfDeclarations(declarations, pictures)
      },
      refresh: async () => {}
    }
  }
  // Pictures kept from the last run draw the first page before the files are read again.
  const icons = new Map<string, string>()
  for (const held of given ?? []) if (held.icon !== '') icons.set(held.door.name, held.icon)
  let written = given === undefined ? undefined : JSON.stringify({ version: 1, doors: given })

  const derived = (): HeldDoor[] => declaredDoors(deps.entries(), () => undefined).map((held) => ({ ...held, icon: icons.get(held.door.name) ?? '' }))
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
