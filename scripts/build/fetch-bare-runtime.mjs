/**
 * Fetches the Bare runtime Orivon starts Pear desktop apps' workers with: `resources/bare-runtime/bare-runtime.json`
 * pins one npm tarball (`bare-sidecar`, which carries a `bare` program for six systems) by its sha512 integrity, and
 * each target's file inside it by size and sha256. The tarball is checked whole, then only the files of the targets
 * this build packages are taken out of it, checked again, and kept in `resources/bare-runtime/<platform>-<arch>/`,
 * which git ignores. Unlike `fetch-local-nodes.mjs`, whose files each have a name on an IPFS directory, the source is
 * one tarball holding every target, so this is a script of its own.
 *
 * `postinstall`, `npm run dev` and `npm start` call it without `--required`: a failed download prints one line and the
 * browser starts, and a Pear desktop app's worker is then refused with that reason (src/main/bare/runtime-binary.ts).
 * Every `package:*` script passes `--required`, so a release cannot ship without the program.
 *
 * Targets: this machine's operating system and architecture, except on macOS, where one `package:mac` run builds both
 * architectures. `--target <platform>-<arch>` (repeatable) names others, for a build on one machine of another system's
 * package. `ORIVON_BARE_RUNTIME_TARBALL` names a local copy of the tarball to read instead of the network (still checked
 * against its integrity).
 *
 * Plain Node and `fetch`, so it runs on Windows and macOS as it does on Linux (Rule 8).
 */
import { chmod, mkdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { createGunzip } from 'node:zlib'
import { isInvokedDirectly } from '../lib/cli.mjs'
import { fetchExitCode, holdsPinned, isRequired, keepPinned, reportFailures } from './pinned.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const RESOURCES_DIR = join(here, '..', '..', 'resources')
const TIMEOUT_MS = 600_000
const BLOCK = 512
const EXECUTABLE = 0o755

/** The environment variable naming a local copy of the npm tarball. */
export const TARBALL_VARIABLE = 'ORIVON_BARE_RUNTIME_TARBALL'

/** The folder a target's file is kept in, under `resources/bare-runtime/`, and the one the packaged app reads it from. */
export const targetName = (target) => `${target.platform}-${target.arch}`

/** The pin file, as `src/main/bare/runtime-binary.ts` compiles it into the app. */
export function readPin(resources = RESOURCES_DIR) {
  return JSON.parse(readFileSync(join(resources, 'bare-runtime', 'bare-runtime.json'), 'utf8'))
}

/** The pinned targets a package built on this machine carries: its operating system, with every architecture on macOS and its own elsewhere. */
export function defaultTargets(pin, platform = process.platform, arch = process.arch) {
  return pin.targets.filter((target) => target.platform === platform && (platform === 'darwin' || target.arch === arch))
}

/** The pinned targets `--target` names, or the default ones when it is absent; an unpinned name throws. */
export function targetsFromArguments(pin, argv = process.argv) {
  const named = argv.flatMap((argument, index) => (argument === '--target' && argv[index + 1] !== undefined ? [argv[index + 1]] : []))
  if (named.length === 0) return defaultTargets(pin)
  return named.map((name) => {
    const target = pin.targets.find((entry) => targetName(entry) === name)
    if (target === undefined) throw new Error(`--target ${name} is not pinned; the pinned targets are ${pin.targets.map(targetName).join(', ')}`)
    return target
  })
}

/** Throws unless `bytes` are the tarball `integrity` (`sha512-<base64>`) names. */
export function checkIntegrity(bytes, integrity) {
  const [algorithm, expected] = integrity.split('-')
  if (algorithm !== 'sha512' || expected === undefined) throw new Error(`the pin's integrity ${JSON.stringify(integrity)} is not sha512-<base64>`)
  const actual = createHash('sha512').update(bytes).digest()
  const wanted = Buffer.from(expected, 'base64')
  if (!wanted.equals(actual)) throw new Error('the tarball does not match its pinned integrity')
}

/** Pulls exact byte counts out of a stream, and drops the ones nothing wants without joining them. */
class StreamReader {
  #iterator
  #chunks = []
  #length = 0

  constructor(stream) {
    this.#iterator = stream[Symbol.asyncIterator]()
  }

  async #fill(count) {
    while (this.#length < count) {
      const { value, done } = await this.#iterator.next()
      if (done) return
      this.#chunks.push(value)
      this.#length += value.length
    }
  }

  /** The next `count` bytes; null when the stream ended before any; throws when it ended inside them. */
  async read(count) {
    await this.#fill(count)
    if (this.#length === 0) return null
    if (this.#length < count) throw new Error('the tarball ends inside an entry')
    const joined = Buffer.concat(this.#chunks)
    this.#chunks = joined.length > count ? [joined.subarray(count)] : []
    this.#length = joined.length - count
    return joined.subarray(0, count)
  }

  /** Drops the next `count` bytes. */
  async skip(count) {
    let left = count
    while (left > 0) {
      if (this.#length === 0) await this.#fill(1)
      if (this.#length === 0) throw new Error('the tarball ends inside an entry')
      const first = this.#chunks[0]
      if (first.length <= left) {
        this.#chunks.shift()
        this.#length -= first.length
        left -= first.length
      } else {
        this.#chunks[0] = first.subarray(left)
        this.#length -= left
        left = 0
      }
    }
  }

  close() {
    this.#iterator.return?.()
  }
}

const cString = (bytes) => {
  const end = bytes.indexOf(0)
  return bytes.subarray(0, end === -1 ? bytes.length : end).toString('utf8')
}

/** A tar number: octal digits, or base-256 when the first byte's high bit is set. */
function tarNumber(field) {
  if ((field[0] & 0x80) !== 0) return field.subarray(1).reduce((total, byte) => total * 256 + byte, field[0] & 0x7f)
  const text = cString(field).trim()
  return text === '' ? 0 : parseInt(text, 8)
}

/** The `path` and `size` of a pax extended header (`<length> <key>=<value>\n` records). */
function paxFields(data) {
  const fields = {}
  let at = 0
  while (at < data.length) {
    const space = data.indexOf(0x20, at)
    const length = parseInt(data.subarray(at, space).toString('utf8'), 10)
    if (space === -1 || !(length > 0)) break
    const record = data.subarray(space + 1, at + length - 1).toString('utf8')
    const equals = record.indexOf('=')
    if (equals !== -1) fields[record.slice(0, equals)] = record.slice(equals + 1)
    at += length
  }
  return fields
}

/**
 * The bytes of each regular file of a gzipped tar whose path is in `wanted`, as a Map of path to bytes. It reads on only
 * until every one is found; an entry nothing wants is skipped, and no name in the archive decides where anything is
 * written.
 * @param {Uint8Array} tgz
 * @param {ReadonlySet<string>} wanted
 */
export async function extractFiles(tgz, wanted) {
  const found = new Map()
  const reader = new StreamReader(Readable.from([tgz]).pipe(createGunzip()))
  let override = {}
  try {
    for (;;) {
      const header = await reader.read(BLOCK)
      if (header === null || header.every((byte) => byte === 0)) break
      const type = String.fromCharCode(header[156] === 0 ? 0x30 : header[156])
      const size = Number(override.size ?? tarNumber(header.subarray(124, 136)))
      const prefix = cString(header.subarray(345, 500))
      const name = override.path ?? override.longName ?? (prefix === '' ? cString(header.subarray(0, 100)) : `${prefix}/${cString(header.subarray(0, 100))}`)
      const padded = Math.ceil(size / BLOCK) * BLOCK
      if (type === 'x' || type === 'g' || type === 'L') {
        const data = (await reader.read(padded))?.subarray(0, size) ?? Buffer.alloc(0)
        if (type === 'x') override = { ...override, ...paxFields(data) }
        else if (type === 'L') override = { ...override, longName: cString(data) }
        continue
      }
      override = {}
      if (type === '0' && wanted.has(name) && !found.has(name)) {
        found.set(name, (await reader.read(padded))?.subarray(0, size) ?? Buffer.alloc(0))
        if (found.size === wanted.size) break
      } else {
        await reader.skip(padded)
      }
    }
  } finally {
    reader.close()
  }
  return found
}

/** The tarball's bytes, checked against the pin: the local copy `local` names, else the registry's file. */
async function pinnedTarball(source, { local, fetchImpl }) {
  let bytes
  if (local !== undefined && local !== '') {
    bytes = await readFile(local)
  } else {
    const response = await fetchImpl(source.tarball, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${source.tarball}`)
    bytes = Buffer.from(await response.arrayBuffer())
  }
  checkIntegrity(bytes, source.integrity)
  return bytes
}

const messageOf = (error) => (error instanceof Error ? error.message : String(error))

/**
 * Puts each target's file in `resources/bare-runtime/<platform>-<arch>/`, fetching the tarball only when one is missing
 * or altered. Resolves to the failures, one line each; an empty list means every target is in place and executable.
 *
 * @param {object} [options]
 * @param {string} [options.resources] The resources folder, for a test to point elsewhere.
 * @param {readonly object[]} [options.targets] The pin's targets to fetch; the default ones when absent.
 * @param {string} [options.local] A local copy of the tarball to read instead of the network.
 * @param {(url: string, init?: object) => Promise<{ ok: boolean, status: number, arrayBuffer: () => Promise<ArrayBuffer | SharedArrayBuffer> }>} [options.fetchImpl] The download, for a test to replace.
 * @returns {Promise<string[]>}
 */
export async function fetchBareRuntime({ resources = RESOURCES_DIR, targets, local = process.env[TARBALL_VARIABLE], fetchImpl = fetch } = {}) {
  const pin = readPin(resources)
  const chosen = targets ?? defaultTargets(pin)
  const folder = (target) => join(resources, 'bare-runtime', targetName(target))
  const fileOf = (target) => join(folder(target), posix.basename(target.file))
  const missing = []
  for (const target of chosen) {
    if (await holdsPinned(fileOf(target), target)) await chmod(fileOf(target), EXECUTABLE)
    else missing.push(target)
  }
  if (missing.length === 0) return []
  let found
  try {
    found = await extractFiles(await pinnedTarball(pin.source, { local, fetchImpl }), new Set(missing.map((target) => target.file)))
  } catch (error) {
    return [`could not get ${pin.source.package}@${pin.source.version}: ${messageOf(error)}`]
  }
  const failures = []
  for (const target of missing) {
    const bytes = found.get(target.file)
    if (bytes === undefined) {
      failures.push(`${targetName(target)}: ${target.file} is not in the tarball`)
      continue
    }
    try {
      await mkdir(folder(target), { recursive: true })
      await keepPinned(fileOf(target), target, async () => bytes, 'it does not match its pinned size and sha256')
      await chmod(fileOf(target), EXECUTABLE)
    } catch (error) {
      failures.push(`${targetName(target)}: could not keep ${posix.basename(target.file)}: ${messageOf(error)}`)
    }
  }
  return failures
}

if (isInvokedDirectly(import.meta.url)) {
  const failures = await fetchBareRuntime({ targets: targetsFromArguments(readPin()) })
  reportFailures('fetch-bare-runtime', failures, 'the Bare runtime stays missing, and an app that starts a Bare worker is refused with that reason')
  process.exit(fetchExitCode(failures, isRequired()))
}
