// `capabilities.bare` (provisional), split out of ./capabilities.ts (docs/development/code-guidelines.md Rule 2). Same
// stance as manifest.ts: THE INPUT IS ADVERSARIAL, every check REJECTS rather than repairs, and every rejection reason
// is developer-facing. The broker's side (what may start, and for whom) is not here: this file only reads the shape.

import type { BareCapability, BareWorkerCapability } from '../../contracts/index.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { urlCharacterIn } from '../../broker/policy/pack-path.js'
import { describeValue, extraKey, isAny, isRecord, optionalStringArray, reject, validateRelativePath } from './manifest.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads these lists against the contract's own, in `contracts/bare.ts`. */
const BARE_CAPABILITY_KEYS = ['worker']
const BARE_WORKER_CAPABILITY_KEYS = ['pack', 'entries']

/** AI-chosen, awaiting owner confirmation: a worker pack has a handful of start points, never a directory listing. */
const MAX_BARE_ENTRIES = 32

/** A folder, written relative to the bundle's root with one `/` at its end: `workers/`. */
function readPack (raw: Record<string, unknown>, path: string): string {
  const pack = ownProperty(raw, 'pack', isAny)
  const field = `${path}.pack`
  if (pack === undefined) reject(`${field} is required`)
  if (typeof pack !== 'string') reject(`${field} must be a string, got ${describeValue(pack)}`)
  if (!pack.endsWith('/') || pack.endsWith('//')) reject(`${field} must be a folder ending in a single "/", got ${describeValue(pack)}`)
  const folder = pack.slice(0, -1)
  if (folder.length === 0) reject(`${field} must name a folder of the bundle, not its root`)
  rejectUrlCharacter(folder, field)
  validateRelativePath(field, folder)
  rejectAmbiguousPath(folder, field)
  return pack
}

/** Pack-relative start points: files of the pack, each a path that stays inside it, none repeated. */
function readEntries (raw: Record<string, unknown>, path: string): readonly string[] {
  const entries = ownProperty(raw, 'entries', isAny)
  const field = `${path}.entries`
  if (entries === undefined) reject(`${field} is required`)
  if (Array.isArray(entries) && entries.length === 0) reject(`${field} must name at least one entry`)
  const seen = new Set<string>()
  const read = optionalStringArray(raw, path, 'entries', MAX_BARE_ENTRIES, (entry, index) => {
    const at = `${field}[${String(index)}]`
    rejectUrlCharacter(entry, at)
    validateRelativePath(at, entry)
    rejectAmbiguousPath(entry, at)
    if (seen.has(entry)) reject(`${at} repeats an earlier entry`)
    seen.add(entry)
  })
  return read ?? []
}

/** The host refuses these when it writes the pack, so an app that named one would install and never start its worker. */
function rejectUrlCharacter (relative: string, field: string): void {
  const character = urlCharacterIn(relative)
  if (character !== undefined) reject(`${field} must not hold a "${character}", which a URL reads as something else: ${describeValue(relative)}`)
}

/**
 * What `validateRelativePath` lets through and a pack must not: `a//b` names `a/b` on every file system, so two spellings
 * of one file would both pass a list that checks one, and a backslash, which its URL parsing reads as a `/`, separates
 * on Windows and would walk out of a folder there.
 */
function rejectAmbiguousPath (relative: string, field: string): void {
  if (relative.includes('\\')) reject(`${field} must use "/" as its separator, got ${describeValue(relative)}`)
  if (relative.split('/').includes('')) reject(`${field} has an empty path segment: ${describeValue(relative)}`)
}

function readWorker (raw: unknown, path: string): BareWorkerCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, BARE_WORKER_CAPABILITY_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)
  return { pack: readPack(raw, path), entries: readEntries(raw, path) }
}

/** `worker` is the only declaration, so an empty object declares nothing, and a manifest that means "none" says nothing. */
export function readBare (raw: unknown, path: string): BareCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, BARE_CAPABILITY_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)
  const worker = ownProperty(raw, 'worker', isAny)
  if (worker === undefined) reject(`${path} declares nothing: name worker, or omit bare`)
  return { worker: readWorker(worker, `${path}.worker`) }
}
