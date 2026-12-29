// The one door that lends a declaration's page files, secrets and settings of the profile, once (`host-offer.ts` is the wire). A packet's listing names what it takes over (`FileCarry`,
// `SecretCarry`, `SettingCarry` in `../shipped-bundle/packet.ts`); this reads those names and knows no file and no setting: it lists the files and folders it was given, opens and seals the
// vault values it was given for the page's principal, reads the settings it was given as the settings file holds them, and offers all as one offer. What a page is offered: each file under its
// path in the profile (a folder's files under the folder's path), each sealed secret as a text under the name the listing wrote, so the secret is never plain on this door and only that page
// can open it, and each setting as the JSON text of its value under the key the earlier build wrote (a switch or a short text: nothing sealed). The earlier files are removed, the secret's
// vault entry forgotten and the settings taken out of the file (which puts each back to its default), only after the page says it holds what it was offered; a move the browser cannot make
// leaves them where they are and the page's node down: the door answers "failed" with the reason's code, never "none", and the next start looks again. While the browser cannot seal yet,
// or has not read its settings, the move is neither tried nor recorded: the door answers "not ready" and is asked again, so the page waits and never starts on empty storage beside what is coming. A page that could not finish its copy (it says so, and it took nothing) is no recorded
// failure: the report says why and the next start offers the same again. What is left on disk says whether there is a move to make (no flag): it runs while it is there and the move is
// not done. The state is a small file beside them, never a secret and never a path. No Electron: the secret store, the sealing and the report are given.

import { createReadStream, readFileSync } from 'node:fs'
import { lstat, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { MAX_OFFERED_FILES, OFFER_NOT_READY, importedAll } from '../../integrations/host-offer-wire.js'
import type { Imported, OfferedFile } from '../../integrations/host-offer-wire.js'
import type { SecretCarry } from '../shipped-bundle/packet.js'
import type { CredentialVault } from '../keyring/credential-vault.js'
import { offerFailed } from './host-offer.js'
import type { HostOffer, OfferFailed, OfferMaker } from './host-offer.js'

/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const NOT_MOVED_WORDS = "A file this browser carries into an integration's page was left where it is, and the page's node stays down rather than start empty"
/** The words a report gives when the page could not finish its copy: the page's node stays down and the next start offers the same again. */
export const HELD_WORDS = "What this browser carries into an integration's page could not be taken in, so its node stays down; the next start offers it again"
/** The words a report gives when the page's node has files of its own: it runs on them, and what an earlier version kept stays in the profile. */
export const APART_WORDS = 'What an earlier version kept stays where it is: the node of the page it was meant for has files of its own and runs on them'
/** The words a report gives while the move waits for the browser to be able to seal: the page does not start until what it is owed is carried. */
export const WAITING_WORDS = "Waiting to carry what an integration's page is owed into it; its node starts once it is carried"

/** The note's area for the carries of one declaration's page, so a report names the page and never a file. */
export const CARRY_AREA = 'carry'

/** The longest text of a setting's value the door lends: a switch, a number or a short text; anything longer is no value a page could take. */
const MAX_SETTING_CHARS = 2048

/** The text a setting's value is offered as, or undefined for a value that is none a page could take (an object, a list, `null`, a number that is not finite, a text too long). */
export function settingText (value: unknown): string | undefined {
  if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= MAX_SETTING_CHARS)) return JSON.stringify(value)
  return undefined
}

/** The state file's name when a listing gives none: made from the declaration the carries go to. */
export const stateFileOf = (declaration: string): string => `carried-${declaration.replace(/[^a-z0-9-]/gi, '-')}.json`

type MoveState = { readonly state: 'imported' | 'done' } | { readonly state: 'failed', readonly why: string }

/** A plain relative path under the profile's folder, with no empty, `.` or `..` segment: anything else is no path a listing may name. */
export const isProfilePath = (path: string): boolean => path !== '' && !path.startsWith('/') && !path.includes('\\') && path.length <= 256 && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')

const SECRET_NAME = /^([A-Za-z0-9][A-Za-z0-9._-]{0,63}\.json)#([a-z0-9][a-z0-9-]{0,63})$/

/** The vault file and the id a `SecretCarry.secret` names, or undefined for a name that is not `<vault file>#<id>`. */
export function secretParts (secret: string): { readonly file: string, readonly id: string } | undefined {
  const match = SECRET_NAME.exec(secret)
  return match?.[1] === undefined || match[2] === undefined ? undefined : { file: match[1], id: match[2] }
}

/** The settings an earlier build kept in the browser's settings file, as the door reads them and puts them back to their defaults. */
export interface CarriedSettings {
  /** The keys to lend, as the earlier build wrote them. */
  readonly keys: readonly string[]
  /** What the settings file holds under `key`, as the file gave it; undefined when it holds none (the person never changed the setting, so there is nothing to lend). */
  readonly read: (key: string) => unknown
  /** Takes `key` out of the file, which puts the setting back to its default. */
  readonly forget: (key: string) => void
  /** Whether the file has been read: before that every key reads as none, which is no proof that nothing is owed. */
  readonly ready: () => boolean
}

export interface CarryDeps {
  /** The profile's folder. */
  readonly folder: string
  /** The files and folders to lend, as paths under the profile's folder. */
  readonly files: readonly string[]
  /** The vault values to lend, each named `<vault file>#<id>`. */
  readonly secrets: readonly Pick<SecretCarry, 'secret' | 'encoding'>[]
  /** The settings to lend. */
  readonly settings?: CarriedSettings
  /** The file, under the profile's folder, that records how far the move went. */
  readonly state: string
  /** The vault in the profile's file `file`, opened only when the file is there. */
  readonly vault: (file: string) => Pick<CredentialVault, 'get' | 'has' | 'remove'>
  /** Seals bytes for the page's principal; rejects when it cannot. */
  readonly seal: (plain: Uint8Array) => Promise<Uint8Array>
  /** Opens what `seal` made, to check it before it is lent. */
  readonly open: (sealed: Uint8Array) => Promise<Uint8Array>
  /** Told the secret, so a log line or a report that came to hold it is scrubbed of it. */
  readonly note: (secret: string) => void
  /** One line for the log: counts and states, never a path and never a secret. */
  readonly say: (line: string) => void
  /** A move that did not happen, for the report: a short reason in `why` (lowercase letters, digits and hyphens). */
  readonly refuse: (why: string) => void
  /** A move the page could not finish, for the report: nothing is recorded, the node stays down and the next start offers the same again. `why` is a closed code. */
  readonly held: (why: string) => void
  /** The page's node runs on files of its own, so the move will not happen, for the report: nothing is recorded and nothing is removed. */
  readonly apart: () => void
  /** A move that waits for the browser to be able to seal, for the report: told once for each maker, however often the door asks again. */
  readonly waiting: () => void
}

/** What `seal` throws while the browser cannot seal yet (its broker is not published): the offer is "not ready", asked again, and nothing is recorded. */
export class NotReady extends Error {
  constructor () {
    super('the browser is not ready to seal')
    this.name = 'NotReady'
  }
}

/** A reason the move cannot go on, in words a report may keep. */
class Refused extends Error {
  constructor (readonly why: string) {
    super(why)
    this.name = 'Refused'
  }
}

const exists = async (path: string): Promise<boolean> => await lstat(path).then(() => true, () => false)

/** The state, or undefined before any move was tried. A file that cannot be read is a failure: when unsure, nothing is moved and nothing is deleted. */
function readState (path: string): MoveState | undefined {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ENOENT' ? undefined : { state: 'failed', why: 'state-unreadable' }
  }
  try {
    const { state, why } = JSON.parse(text) as { state?: unknown, why?: unknown }
    if (state === 'imported' || state === 'done') return { state }
    if (state === 'failed') return { state, why: typeof why === 'string' ? why : 'unknown' }
  } catch {
    // falls through
  }
  return { state: 'failed', why: 'state-unreadable' }
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index])

/** Whether the vault's file is one this build reads: a file that is not leaves the vault in memory, so a missing id in it is no proof that the secret is gone. */
function readableVault (path: string): boolean {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown, secrets?: unknown } | null
    return parsed?.version === 1 && typeof parsed.secrets === 'object' && parsed.secrets !== null && !Array.isArray(parsed.secrets)
  } catch {
    return false
  }
}

/** The files under `root`, as paths from `prefix` and with `/` between segments. A link or anything but a file or a folder refuses the move; a lock folder a killed node left is no data. */
async function listFiles (base: string, prefix: string, found: Array<OfferedFile & { readonly real: string }>): Promise<void> {
  for (const entry of await readdir(join(base, ...prefix.split('/')), { withFileTypes: true })) {
    const path = `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      if (!entry.name.endsWith('.lock')) await listFiles(base, path, found)
    } else if (entry.isFile()) {
      found.push({ path, size: (await lstat(join(base, ...path.split('/')))).size, real: join(base, ...path.split('/')) })
      if (found.length > MAX_OFFERED_FILES) throw new Refused('too-many-files')
    } else {
      throw new Refused('unusual-file')
    }
  }
}

const reasonOf = (error: unknown): string => {
  if (error instanceof Refused) return error.why
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[a-z]{1,24}$/.test(code) ? `seal-${code}` : 'prepare-failed'
}

/**
 * The offer for the page's host, made at each of its starts and asked again while it answers "not ready": nothing once a move has been tried (the state says so) or when there is
 * nothing to move, the removal when an import was confirmed but the removal did not finish, "not ready" while the browser cannot seal a secret yet, and otherwise the files and
 * the sealed secrets.
 */
export function carryOffer (deps: CarryDeps): OfferMaker {
  const stateFile = join(deps.folder, deps.state)
  const absolute = (path: string): string => join(deps.folder, ...path.split('/'))
  const secrets = deps.secrets.flatMap(({ secret, encoding }) => { const parts = secretParts(secret); return parts === undefined ? [] : [{ secret, encoding, ...parts }] })
  const settingKeys = deps.settings?.keys ?? []

  const record = (state: MoveState): void => { writeFileAtomic(stateFile, JSON.stringify(state), 0o600) }

  let waited = false
  /** The door's "not ready", with the log line and the report's note once. */
  const wait = (): typeof OFFER_NOT_READY => {
    if (!waited) {
      waited = true
      deps.say('[orivon][carry] a move into a page waits until the browser can seal and has read its settings; the page does not start before it is carried')
      deps.waiting()
    }
    return OFFER_NOT_READY
  }

  /**
   * The browser could not carry what is owed: the reason is recorded and reported, the files stay, and the door answers "failed" (never "none"), so the page's node stays down instead of
   * starting empty beside them. The next start looks again.
   */
  const fail = (why: string): OfferFailed => {
    try {
      record({ state: 'failed', why })
    } catch {
      deps.say(`[orivon][carry] the move's state could not be written (${why})`)
    }
    deps.say(`[orivon][carry] what a page is owed was not moved: ${why}; it stays where it is, and the page's node stays down`)
    deps.refuse(why)
    return offerFailed(why)
  }

  /** A state file nobody can read: nothing is recorded over it, and the node stays down. */
  const unreadable = (why: string): OfferFailed => {
    deps.refuse(why)
    return offerFailed(why)
  }

  /** The page could not carry what it was offered in: nothing is recorded, so the next start offers it again, and the report says why and that the node stays down. */
  const held = (why: string): void => {
    deps.say(`[orivon][carry] the page could not take what it was offered: ${why}; the files stay and the next start offers them again`)
    deps.held(why)
  }

  /** Removes what was moved, then says so. A removal that does not finish leaves the state as it is, and the next start finishes it. */
  async function finish (moved: string): Promise<void> {
    try {
      for (const path of deps.files) await rm(absolute(path), { recursive: true, force: true })
      await forgetSecrets()
      for (const key of settingKeys) deps.settings?.forget(key)
      record({ state: 'done' })
      deps.say(`[orivon][carry] what a page was owed was moved into it (${moved}) and the earlier copies were removed`)
    } catch {
      deps.say('[orivon][carry] the earlier copies could not all be removed; the next start tries again')
    }
  }

  /** Forgets each moved secret in its vault, and removes a vault file that holds nothing else. */
  async function forgetSecrets (): Promise<void> {
    const files = new Set(secrets.map(({ file }) => file))
    for (const file of files) {
      if (!(await exists(absolute(file)))) continue
      const vault = deps.vault(file)
      for (const { id, file: from } of secrets) if (from === file && vault.has(id)) await vault.remove(id)
      if (readableVault(absolute(file)) && Object.keys((JSON.parse(readFileSync(absolute(file), 'utf8')) as { secrets: object }).secrets).length === 0) await rm(absolute(file), { force: true })
    }
  }

  async function prepare (): Promise<{ files: Array<OfferedFile & { readonly real: string }>, values: Record<string, string> }> {
    const files: Array<OfferedFile & { readonly real: string }> = []
    for (const path of deps.files) {
      const real = absolute(path)
      const found = await lstat(real).catch(() => undefined)
      if (found === undefined) continue
      if (found.isDirectory()) await listFiles(deps.folder, path, files)
      else if (found.isFile()) files.push({ path, size: found.size, real })
      else throw new Refused('unusual-file')
      if (files.length > MAX_OFFERED_FILES) throw new Refused('too-many-files')
    }
    const values: Record<string, string> = {}
    for (const { secret, file, id, encoding } of secrets) {
      if (!(await exists(absolute(file)))) continue
      const vault = deps.vault(file)
      // A vault this build cannot read is not read as "no secret": whatever the secret opens could not then be opened by anything. A readable vault without the id owes nothing.
      if (!vault.has(id)) {
        if (!readableVault(absolute(file))) throw new Refused('key-file-unreadable')
        continue
      }
      const value = await vault.get(id)
      if (value === undefined) throw new Refused('key-locked')
      deps.note(value)
      if (encoding === 'hex' && !/^(?:[0-9a-f]{2})+$/.test(value)) throw new Refused('key-unusable')
      const plain = encoding === 'hex' ? Uint8Array.from(Buffer.from(value, 'hex')) : new TextEncoder().encode(value)
      try {
        const sealed = await deps.seal(plain)
        if (!sameBytes(await deps.open(sealed), plain)) throw new Refused('seal-mismatch')
        values[secret] = Buffer.from(sealed).toString('base64')
      } finally {
        plain.fill(0)
      }
    }
    for (const key of settingKeys) {
      const text = settingText(deps.settings?.read(key))
      if (text !== undefined) values[key] = text
    }
    return { files, values }
  }

  return async () => {
    const state = readState(stateFile)
    if (state?.state === 'imported') {
      await finish('confirmed earlier')
      return undefined
    }
    if (state?.state === 'done') return undefined
    // Before the settings file is read every key reads as none, so a setting that is owed would look like a move with nothing to make: the page waits.
    if (settingKeys.length > 0 && deps.settings?.ready() !== true) return wait()
    let owed = false
    for (const path of deps.files) if (await exists(absolute(path))) owed = true
    for (const { file } of secrets) if (await exists(absolute(file))) owed = true
    for (const key of settingKeys) if (deps.settings?.read(key) !== undefined) owed = true
    if (!owed) return undefined
    // A move that failed before is looked at again: what is owed is still there, and whatever kept it (a locked secret store) may be gone. A state file that cannot be read
    // is no state to retry from: when unsure nothing is moved, and the node stays down.
    if (state?.state === 'failed' && state.why === 'state-unreadable') return unreadable(state.why)
    let prepared: Awaited<ReturnType<typeof prepare>>
    try {
      prepared = await prepare()
    } catch (error) {
      if (error instanceof NotReady) return wait()
      return fail(reasonOf(error))
    }
    const { files, values } = prepared
    if (files.length === 0 && Object.keys(values).length === 0) {
      await finish('nothing in them')
      return undefined
    }
    const byPath = new Map(files.map((file) => [file.path, file.real]))
    const listed: OfferedFile[] = files.map(({ path, size }) => ({ path, size }))
    const sealed = Object.keys(values).length - settingKeys.filter((key) => key in values).length
    const lent = settingKeys.filter((key) => key in values).length
    const moved = `${String(files.length)} files, ${String(files.reduce((sum, file) => sum + file.size, 0))} bytes${sealed > 0 ? `, ${String(sealed)} sealed` : ''}${lent > 0 ? `, ${String(lent)} settings` : ''}`
    const offer: HostOffer = {
      offered: { files: listed, values },
      read: async (path) => {
        const real = byPath.get(path)
        if (real === undefined || !(await lstat(real)).isFile()) return undefined
        return Readable.toWeb(createReadStream(real)) as ReadableStream<Uint8Array>
      },
      imported: async (said: Imported) => {
        // A page that took none of what this offer lent took nothing of it: the word of the whole is "no", or its list holds none of this offer's files (a page that left this part to the next start and
        // carried another part lent beside it). Nothing is recorded and the next start offers it again; a list of some of its files and not all is the page holding other files than were offered.
        if (!said.ok && said.apart === true) {
          deps.say("[orivon][carry] the page's node has files of its own and runs on them; what an earlier version kept stays where it is")
          deps.apart()
          return
        }
        if (!said.ok || (listed.length > 0 && said.files.length === 0)) {
          held('page-did-not-import')
          return
        }
        if (!importedAll(listed, said.files)) {
          held('page-files-differ')
          throw new Error('the page holds other files than were offered')
        }
        try {
          record({ state: 'imported' })
        } catch (error) {
          deps.say("[orivon][carry] the move's confirmation could not be written; the earlier files stay")
          // Settings alone are read again at the next start and nothing is lost by it, so the word is not refused: offers lent beside this one share it.
          if (listed.length === 0 && sealed === 0) return
          throw error
        }
        await finish(moved)
      }
    }
    return offer
  }
}
