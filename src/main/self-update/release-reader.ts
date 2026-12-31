// Reads a release's signed list from a source and downloads the packages it names. Each source is a fetch and a base
// address handed in; an address is built from those and a version or a name the signed list or the tag check admits,
// never taken from an answer. No Electron: the real fetches are ./release-reader-runner.ts.
import { CONTENT_ROOT_HEADER } from '../../loader/fetch/content-root.js'
import type { PackageFile, ReleaseReader, SignedRelease, SourceAnswer, UpdateSource } from './auto-update-types.js'
import { compareVersions, parseVersion } from './github-release-version.js'
import type { ParsedVersion } from './github-release-version.js'
import { downloadPackage } from './package-download.js'
import type { PackageFetch } from './package-download.js'
import { MANIFEST_NAME, MAX_MANIFEST_BYTES, MAX_SIGNATURE_BYTES, SIGNATURE_NAME, verifyManifest } from './update-manifest.js'

/** How long a read of the small files may take. The name waits for Orivon to resolve and prove it. */
const NAME_LIST_TIMEOUT_MS = 3 * 60_000
const GITHUB_LIST_TIMEOUT_MS = 30_000
/** How long a download may go without a byte. The name's blocks can be far apart. */
export const NAME_IDLE_MS = 5 * 60_000
export const GITHUB_IDLE_MS = 60_000

const PLAIN_TAG = /^v?(\d+\.\d+\.\d+)$/

export interface ReleaseReaderDeps {
  readonly name: { readonly fetch: PackageFetch, /** Without a trailing slash. */ readonly base: string }
  readonly github: { readonly fetch: PackageFetch, /** The list of releases. */ readonly list: string, /** `<download>/<tag>/<file>`. */ readonly download: string }
  readonly keys: readonly string[]
  readonly log: (message: string) => void
  readonly idleMs?: Partial<Record<UpdateSource, number>>
}

/** The body of `response` if it is at most `max` bytes, read without going past it; rejects otherwise. */
async function readCapped (response: Response, max: number): Promise<Uint8Array> {
  if (response.body === null) return new Uint8Array(0)
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const step = await reader.read()
    if (step.done) break
    size += step.value.byteLength
    if (size > max) {
      reader.cancel().catch(() => {})
      throw new Error('an answer was larger than allowed')
    }
    parts.push(step.value)
  }
  return Buffer.concat(parts)
}

const good = (response: Response): boolean => response.status === 200 || response.status === 206
const drop = (response: Response): void => { response.body?.cancel().catch(() => {}) }
const reason = (error: unknown): string => error instanceof Error ? error.message : String(error)
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

interface Listed { readonly tag: string, readonly version: string, readonly parsed: ParsedVersion, readonly publishedAt?: number, readonly signed: boolean }

/** The newest full release of GitHub's list, read as untrusted: no draft, no pre-release, a plain version tag. */
function newestFull (list: unknown): Listed | null {
  if (!Array.isArray(list)) return null
  let best: Listed | null = null
  for (const entry of list as unknown[]) {
    if (!isRecord(entry) || entry['draft'] === true || entry['prerelease'] !== false) continue
    const tag = entry['tag_name']
    const version = typeof tag === 'string' ? PLAIN_TAG.exec(tag)?.[1] : undefined
    const parsed = version === undefined ? null : parseVersion(version)
    if (typeof tag !== 'string' || version === undefined || parsed === null) continue
    if (best !== null && compareVersions(parsed, best.parsed) <= 0) continue
    const assets = Array.isArray(entry['assets']) ? entry['assets'] as unknown[] : []
    const names = new Set(assets.map((asset) => isRecord(asset) ? asset['name'] : undefined))
    const published = typeof entry['published_at'] === 'string' ? Date.parse(entry['published_at']) : Number.NaN
    best = {
      tag,
      version,
      parsed,
      signed: names.has(MANIFEST_NAME) && names.has(SIGNATURE_NAME),
      ...(Number.isFinite(published) ? { publishedAt: published } : {})
    }
  }
  return best
}

export function createReleaseReader (deps: ReleaseReaderDeps): ReleaseReader {
  const tags = new Map<string, string>()

  /** The two signed files at `list` and `signature`, verified. `absent` says which answer means the file is not there at all. */
  const signed = async (source: UpdateSource, list: string, signature: string, fetch: PackageFetch, timeoutMs: number, absent: (response: Response) => boolean): Promise<SourceAnswer> => {
    const stop = AbortSignal.timeout(timeoutMs)
    const get = async (url: string): Promise<Response> => await fetch(url, { headers: {}, signal: stop })
    const answers = await Promise.all([get(list), get(signature)])
    if (answers.some(absent)) {
      answers.forEach(drop)
      return { kind: 'none' }
    }
    const bad = answers.find((response) => !good(response))
    if (bad !== undefined) {
      answers.forEach(drop)
      return { kind: 'failed', why: `the signed list was answered ${String(bad.status)}` }
    }
    const [bytes, signatureBytes] = await Promise.all([readCapped(answers[0], MAX_MANIFEST_BYTES), readCapped(answers[1], MAX_SIGNATURE_BYTES)])
    const text = new TextDecoder().decode(signatureBytes).trim()
    const verified = verifyManifest(bytes, text, deps.keys)
    if (!verified.ok) return { kind: 'failed', why: verified.reason }
    return { kind: 'release', release: { version: verified.version, files: verified.files, list: bytes, signature: text, source } }
  }

  const fromName = async (): Promise<SourceAnswer> => await signed(
    'name',
    `${deps.name.base}/${MANIFEST_NAME}`,
    `${deps.name.base}/${SIGNATURE_NAME}`,
    deps.name.fetch,
    NAME_LIST_TIMEOUT_MS,
    // A 404 that names the content root says the folder was proved and has no such file; one without it says nothing was.
    (response) => response.status === 404 && response.headers.has(CONTENT_ROOT_HEADER)
  )

  const fromGithub = async (): Promise<SourceAnswer> => {
    const response = await deps.github.fetch(deps.github.list, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(GITHUB_LIST_TIMEOUT_MS) })
    if (response.status === 404) { drop(response); return { kind: 'none' } }
    if (!good(response)) { drop(response); return { kind: 'failed', why: `GitHub answered ${String(response.status)}` } }
    const newest = newestFull(await response.json())
    if (newest === null) return { kind: 'none' }
    const when = newest.publishedAt === undefined ? {} : { publishedAt: newest.publishedAt }
    if (!newest.signed) return { kind: 'none', unsigned: { version: newest.version, ...when } }
    const at = `${deps.github.download}/${encodeURIComponent(newest.tag)}`
    const answer = await signed('github', `${at}/${MANIFEST_NAME}`, `${at}/${SIGNATURE_NAME}`, deps.github.fetch, GITHUB_LIST_TIMEOUT_MS, () => false)
    if (answer.kind !== 'release') return answer
    // A signed list of an older release attached to a newer tag is not the list of that tag.
    if (answer.release.version !== newest.version) return { kind: 'failed', why: `the list of ${newest.tag} is for version ${answer.release.version}` }
    tags.set(newest.version, newest.tag)
    return { ...answer, ...when }
  }

  return {
    async read (source) {
      let answer: SourceAnswer
      try {
        answer = source === 'name' ? await fromName() : await fromGithub()
      } catch (error) {
        answer = { kind: 'failed', why: reason(error) }
      }
      if (answer.kind === 'failed') deps.log(`reading a release from ${source} failed: ${answer.why}`)
      return answer
    },
    async download (release: SignedRelease, file: PackageFile, dir, progress, signal) {
      const listed = release.files.find((entry) => entry.name === file.name && entry.sha256 === file.sha256 && entry.size === file.size)
      if (listed === undefined) throw new Error(`${file.name} is not in the release's signed list`)
      const name = encodeURIComponent(listed.name)
      const tag = tags.get(release.version) ?? `v${release.version}`
      const { fetch } = release.source === 'name' ? deps.name : deps.github
      const url = release.source === 'name' ? `${deps.name.base}/${name}` : `${deps.github.download}/${encodeURIComponent(tag)}/${name}`
      const idleMs = deps.idleMs?.[release.source] ?? (release.source === 'name' ? NAME_IDLE_MS : GITHUB_IDLE_MS)
      return await downloadPackage({ fetch, url, dir, version: release.version, file: listed, idleMs, progress, signal })
    }
  }
}
