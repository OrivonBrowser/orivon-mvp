// Where an import of a site being built may come from: a file in the site's own folder, or a package of the curated set, and nothing else. Pure over
// the names of the files and the names in the set, so the tests ask the same question the build's resolver asks. A refusal says in words what to change.
import { checkPath } from '../workspace/paths.js'

/** What went wrong in a build, as the model reads it: `import` a name that cannot be resolved, `check` a file of the set that failed its pin, `source` the site's own code. */
export interface Problem {
  readonly kind: 'import' | 'check' | 'source'
  readonly words: string
}

export interface CuratedView {
  /** Every name the set holds, such as `preact` and `preact/hooks`. */
  readonly specifiers: readonly string[]
  /** The names whose file did not match its pinned hash, which are refused. */
  readonly failed: ReadonlySet<string>
}

export interface ResolveView {
  /** The files of the site, by path relative to its folder. */
  readonly files: ReadonlySet<string>
  readonly curated: CuratedView
}

export interface ResolveRequest {
  readonly specifier: string
  /** The path of the file that imports it, relative to the site's folder, or the name in the set; null for the entry. */
  readonly importer: string | null
  /** The kind of import the bundler reports: `entry-point`, `import-statement`, `import-rule`, `url-token`, and so on. */
  readonly kind: string
  /** Whether the importer is a file of the site or a package of the set. */
  readonly namespace: 'site' | 'curated' | null
}

export type Resolution =
  | { readonly kind: 'file', readonly path: string }
  | { readonly kind: 'curated', readonly specifier: string }
  /** A reference the bundler leaves as it is written. */
  | { readonly kind: 'external' }
  | { readonly kind: 'refused', readonly problem: Problem }

/** Extensions tried after the exact name, in order, and again after a folder's `index`. */
export const IMPORT_EXTENSIONS = ['.js', '.jsx', '.mjs', '.ts', '.tsx', '.json', '.css'] as const

/** What a `url()` of a style sheet may hold as it stands: data written in the file, or a shape of the page. Neither is fetched. */
const IN_THE_PAGE = /^(?:data:|#)/i
const ADDRESS = /^(?:\/\/|[a-z][a-z0-9+.-]+:)/i

const refused = (kind: Problem['kind'], words: string): Resolution => ({ kind: 'refused', problem: { kind, words } })

/** The package a bare name belongs to: `@scope/name` whole, otherwise the first name. */
export function packageOf (specifier: string): string {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0] ?? ''
}

const listed = (names: readonly string[]): string => names.join(', ')

function fromSet (request: ResolveRequest, curated: CuratedView): Resolution {
  const { specifier } = request
  if (curated.specifiers.includes(specifier)) {
    return curated.failed.has(specifier)
      ? refused('check', `The package "${specifier}" is in the set but its file failed its check (it is not the file that was pinned), so it was not used and nothing was built.`)
      : { kind: 'curated', specifier }
  }
  const owner = packageOf(specifier)
  const siblings = curated.specifiers.filter((name) => packageOf(name) === owner)
  if (siblings.length > 0) {
    return refused('import', `"${specifier}" is not in the set of packages the agent builds with. The set holds ${listed(siblings)} of "${owner}". A build has no network, so it cannot fetch the rest.`)
  }
  return refused('import', `The package "${owner}" is not in the set of packages the agent builds with (${listed(curated.specifiers)}). A build has no network, so it cannot fetch packages: write the code in a file of the site, or use one from the set.`)
}

/** `specifier` joined to the folder of `importer`, or why it cannot be: the path goes above the site's folder, or breaks the workspace's rules for a path. */
function joined (request: ResolveRequest): { readonly ok: true, readonly path: string } | { readonly ok: false, readonly words: string } {
  const { specifier, importer } = request
  const where = `The import "${specifier}" in "${importer ?? ''}"`
  const stack = (importer ?? '').split('/').slice(0, -1)
  const trimmed = specifier.endsWith('/') ? specifier.slice(0, -1) : specifier
  for (const part of trimmed.split('/')) {
    if (part === '.') continue
    if (part === '..') {
      if (stack.length === 0) return { ok: false, words: `${where} goes outside the site's folder. A site can import only files inside its own folder.` }
      stack.pop()
      continue
    }
    stack.push(part)
  }
  const checked = checkPath(stack.join('/'))
  return checked.ok ? { ok: true, path: checked.path } : { ok: false, words: `${where} cannot be used: ${checked.words}` }
}

function inSite (request: ResolveRequest, files: ReadonlySet<string>): Resolution {
  const found = joined(request)
  if (!found.ok) return refused('import', found.words)
  const base = found.path
  const candidates = [base, ...IMPORT_EXTENSIONS.map((extension) => `${base}${extension}`), ...IMPORT_EXTENSIONS.map((extension) => `${base}/index${extension}`)]
  const path = candidates.find((candidate) => files.has(candidate))
  return path === undefined
    ? refused('import', `The file "${request.specifier}" imported by "${request.importer ?? ''}" is not in the site's folder. Write it there first, or import a file that exists.`)
    : { kind: 'file', path }
}

function entry (specifier: string, files: ReadonlySet<string>): Resolution {
  const checked = checkPath(specifier)
  if (!checked.ok) return refused('import', `The entry "${specifier}" named in site.json cannot be used: ${checked.words}`)
  return files.has(checked.path)
    ? { kind: 'file', path: checked.path }
    : refused('import', `The entry "${specifier}" named in site.json is not a file of the site. Fix "entry" in site.json, or write that file.`)
}

/** What `request` names: a file of the site, a package of the set, or a refusal in words. */
export function resolveImport (request: ResolveRequest, view: ResolveView): Resolution {
  if (request.kind === 'url-token' && IN_THE_PAGE.test(request.specifier)) return { kind: 'external' }
  const { specifier } = request
  if (request.kind === 'entry-point') return entry(specifier, view.files)
  if (ADDRESS.test(specifier)) {
    return refused('import', `"${specifier}" is an address, and a build has no network to fetch it. Copy what you need into a file of the site, or use a package of the set (${listed(view.curated.specifiers)}).`)
  }
  if (specifier.startsWith('./') || specifier.startsWith('../') || specifier === '.' || specifier === '..') {
    if (request.namespace === 'curated') return refused('import', `A package of the set may import only other packages of the set, not "${specifier}".`)
    return inSite(request, view.files)
  }
  if (specifier.startsWith('/') || specifier.includes('\\') || /^[A-Za-z]:/.test(specifier)) {
    return refused('import', `The import "${specifier}" is not inside the site's folder: an import starts with ./ or ../ for a file of the site, or is the name of a package of the set.`)
  }
  return fromSet(request, view.curated)
}
