// The scan of one CID: its folders listed and its files read through `ScanSource`, each file handed to the rules that read it, inside the bounds
// of `./limits.ts`. A bound reached, a file that cannot be read and a name that cannot be asked for are findings of their own: what was not
// checked is said, never passed. The order of the findings does not depend on the order the reads finish in.

import { classOfName, contentOf } from './classify.js'
import { FILE_READ_CONCURRENCY, MAX_FILE_BYTES, MAX_FINDING_TEXT, MAX_FINDINGS, MAX_SCAN_BYTES, MAX_SCAN_DEPTH, MAX_SCAN_FILES, MAX_SCAN_FOLDERS, MAX_SCAN_MS } from './limits.js'
import { scanImage } from './images.js'
import { referenceFileOf, scanReferences } from './references.js'
import { scanSecrets } from './secrets.js'
import { sourceMapComments, sourceMapFile } from './source-maps.js'
import type { FileAnswer, Finding, ReadFailure, ScanReport, ScanSource } from './types.js'
import { MAX_FOLDER_ENTRIES } from '../../protocols/resolution/folder.js'

export interface ScanOptions {
  /** Cancels the scan: it then throws, since a scan the caller gave up on has no report. */
  readonly signal?: AbortSignal | undefined
  readonly now?: (() => number) | undefined
}

const FAILURE_WORDS: Readonly<Record<ReadFailure, string>> = {
  refused: 'its name cannot be asked for',
  limit: 'it is larger than the scan reads',
  unavailable: 'it could not be read from this computer',
  unverifiable: 'what was read did not match its content address',
  'not-found': 'it is not in the content',
  cancelled: 'the read was stopped'
}

/** A name the host can ask for: no control character, no backslash, query or fragment mark, and no dot segment. */
const ASKABLE = /^[^\x00-\x1f\x7f\\?#/]+$/
const askable = (name: string): boolean => name !== '.' && name !== '..' && ASKABLE.test(name)

/** A folder can list one name twice, and a read by path reaches only the first of them, while the whole folder is what gets published. */
const TWICE_WORDS = 'this folder names two entries alike, so only one of them can be checked'

const clip = (text: string): string => text.length > MAX_FINDING_TEXT ? `${text.slice(0, MAX_FINDING_TEXT - 1)}…` : text

const join = (folder: string, name: string): string => folder === '' ? name : `${folder}/${name}`

class Scan {
  readonly findings: Finding[] = []
  files = 0
  folders = 0
  bytes = 0
  omitted = 0
  #stopped = false
  readonly #limits = new Set<string>()

  constructor (private readonly source: ScanSource, private readonly signal: AbortSignal, private readonly started: number, private readonly now: () => number, private readonly caller: AbortSignal | undefined) {}

  /** A warning never takes the place of a finding that blocks: a blocking one is dropped only when every kept one blocks, so a report never passes because of what it left out. */
  add (finding: Finding): void {
    const kept = { ...finding, path: clip(finding.path), reason: clip(finding.reason) }
    if (this.findings.length < MAX_FINDINGS) { this.findings.push(kept); return }
    this.omitted += 1
    if (finding.severity !== 'block') return
    const warning = this.findings.findLastIndex((each) => each.severity !== 'block')
    if (warning !== -1) this.findings[warning] = kept
  }

  /** One limit finding for each bound; the scan stops at every one but the bounds of a single folder. */
  limit (key: string, path: string, reason: string, stop: boolean): void {
    if (!this.#limits.has(key)) { this.#limits.add(key); this.add({ kind: 'limit', severity: 'block', path, reason }) }
    if (stop) this.#stopped = true
  }

  /** Whether the scan is over: the time is up, or a bound stopped it. Throws when the caller left. */
  over (): boolean {
    this.caller?.throwIfAborted()
    if (this.signal.aborted || this.now() - this.started > MAX_SCAN_MS) this.limit('time', '', `the scan ran for ${String(MAX_SCAN_MS / 1000)} seconds and stopped; what is left is unchecked`, true)
    return this.#stopped
  }

  async folder (path: string, depth: number): Promise<void> {
    if (this.over()) return
    if (depth > MAX_SCAN_DEPTH) return this.limit(`depth ${path}`, path, `folders nest deeper than ${String(MAX_SCAN_DEPTH)} levels here; what is below is unchecked`, false)
    if (this.folders >= MAX_SCAN_FOLDERS) return this.limit('folders', path, `the site holds more than ${String(MAX_SCAN_FOLDERS)} folders; the rest are unchecked`, true)
    this.folders += 1
    const answer = await this.source.folder(path, this.signal)
    if (this.over()) return
    if (!answer.ok) return this.add({ kind: 'unreadable', severity: 'block', path, reason: `this folder could not be listed: ${FAILURE_WORDS[answer.failure]}` })
    if (answer.kind === 'file') return await this.file(path, 0)
    if (answer.more) this.limit(`entries ${path}`, path, `this folder holds more than ${String(MAX_FOLDER_ENTRIES)} entries; the rest are unchecked`, false)
    const entries = [...answer.entries].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    const twice = new Set(entries.filter((entry, at) => at > 0 && entry.name === entries[at - 1]?.name).map((entry) => entry.name))
    for (const name of twice) this.add({ kind: 'unreadable', severity: 'block', path: join(path, name), reason: TWICE_WORDS })
    const files: Array<{ readonly path: string, readonly size: number }> = []
    const folders: string[] = []
    for (const entry of entries) {
      if (twice.has(entry.name)) continue
      const path_ = join(path, entry.name)
      if (entry.kind === 'other') this.add({ kind: 'unreadable', severity: 'block', path: path_, reason: 'this is neither a file nor a folder the scan can open' })
      else if (!askable(entry.name)) this.add({ kind: 'unreadable', severity: 'block', path: path_, reason: `this ${entry.kind}'s name cannot be asked for, so ${entry.kind === 'file' ? 'it is' : 'what is in it is'} unchecked` })
      else if (entry.kind === 'file') files.push({ path: path_, size: entry.size })
      else folders.push(path_)
    }
    await this.readFiles(files)
    for (const below of folders) await this.folder(below, depth + 1)
  }

  async readFiles (files: ReadonlyArray<{ readonly path: string, readonly size: number }>): Promise<void> {
    let next = 0
    const lane = async (): Promise<void> => {
      while (next < files.length && !this.over()) {
        const { path, size } = files[next++] as { readonly path: string, readonly size: number }
        await this.file(path, size)
      }
    }
    await Promise.all(Array.from({ length: Math.min(FILE_READ_CONCURRENCY, files.length) }, lane))
  }

  async file (path: string, size: number): Promise<void> {
    if (this.files >= MAX_SCAN_FILES) return this.limit('files', '', `the site holds more than ${String(MAX_SCAN_FILES)} files; the rest are unchecked`, true)
    this.files += 1
    const mapped = sourceMapFile(path)
    if (mapped !== undefined) this.add(mapped)
    if (classOfName(path) === 'not-opened') return
    if (size > MAX_FILE_BYTES) return this.add({ kind: 'limit', severity: 'block', path, reason: `this file is ${String(size)} bytes, over the ${String(MAX_FILE_BYTES)} the scan reads, so it is unchecked` })
    if (this.bytes + size > MAX_SCAN_BYTES) return this.limit('bytes', '', `the files hold more than ${String(MAX_SCAN_BYTES)} bytes the scan reads; the rest are unchecked`, true)
    this.bytes += size
    const answer: FileAnswer = await this.source.file(path, this.signal)
    if (this.over()) return
    if (!answer.ok) return this.add({ kind: answer.failure === 'limit' ? 'limit' : 'unreadable', severity: 'block', path, reason: `this file could not be checked: ${FAILURE_WORDS[answer.failure]}` })
    await this.rules(path, answer.bytes)
  }

  async rules (path: string, bytes: Uint8Array): Promise<void> {
    const content = contentOf(bytes)
    if (content.kind === 'image') {
      for (const finding of scanImage(bytes, path, content.format)) this.add(finding)
      return
    }
    if (content.kind !== 'text') return
    for (const finding of await scanSecrets(content.text, path)) this.add(finding)
    for (const finding of sourceMapComments(content.text, path)) this.add(finding)
    const reading = referenceFileOf(path)
    if (reading !== undefined) for (const finding of scanReferences(content.text, path, reading)) this.add(finding)
  }
}

const ORDER = ['secret', 'location', 'image-metadata', 'source-map', 'limit', 'unreadable', 'other-server']

/** Scans the content `source` reads, from its root. Throws when `options.signal` aborts. */
export async function scanContent (source: ScanSource, options: ScanOptions = {}): Promise<ScanReport> {
  const now = options.now ?? Date.now
  const started = now()
  const timer = AbortSignal.timeout(MAX_SCAN_MS)
  const signal = options.signal === undefined ? timer : AbortSignal.any([options.signal, timer])
  const scan = new Scan(source, signal, started, now, options.signal)
  try {
    await scan.folder('', 0)
  } catch (error) {
    if (options.signal?.aborted === true) throw error
    if (!timer.aborted) throw error
    scan.limit('time', '', `the scan ran for ${String(MAX_SCAN_MS / 1000)} seconds and stopped; what is left is unchecked`, true)
  }
  const findings = [...scan.findings].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || (a.line ?? 0) - (b.line ?? 0))
  return { findings, files: scan.files, folders: scan.folders, bytes: scan.bytes, ms: now() - started, omitted: scan.omitted }
}
