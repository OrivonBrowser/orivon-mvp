// One build, over the bundler it is handed: the entry and the files of the site go in, the script the bundler makes comes out. The bundler reads
// nothing by itself. Every import it meets is answered by `resolveImport`, and every file it loads comes from the files it was given or from the
// set, so a path that leaves the site, a package outside the set and an address are all refused before any file is read.
import type { BuildOptions, BuildResult, Loader, Message, Plugin } from 'esbuild-wasm'
import { MAX_BUILD_PROBLEMS, MAX_PROBLEM_CHARS } from './bounds.js'
import type { SiteFile } from './protocol.js'
import { resolveImport } from './resolve.js'
import type { CuratedView, Problem } from './resolve.js'

export interface Bundler {
  build: (options: BuildOptions) => Promise<BuildResult>
}

/** The packages of the set a build may use: their text, and the names whose file failed its check. */
export interface CuratedSources {
  readonly specifiers: readonly string[]
  readonly sources: ReadonlyMap<string, string>
  readonly failed: ReadonlySet<string>
}

export type Bundled =
  | { readonly ok: true, readonly outputs: readonly SiteFile[], readonly warnings: readonly string[] }
  | { readonly ok: false, readonly problems: readonly Problem[] }

const PLUGIN = 'orivon-site'
const SITE = 'site'
const CURATED = 'curated'

const LOADERS: Readonly<Record<string, Loader>> = { '.js': 'js', '.mjs': 'js', '.jsx': 'jsx', '.ts': 'ts', '.tsx': 'tsx', '.json': 'json', '.css': 'css', '.txt': 'text' }

const extensionOf = (path: string): string => {
  const dot = path.lastIndexOf('.')
  return dot <= path.lastIndexOf('/') ? '' : path.slice(dot).toLowerCase()
}

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

const cut = (text: string): string => text.length > MAX_PROBLEM_CHARS ? `${text.slice(0, MAX_PROBLEM_CHARS - 3)}...` : text

/** A message of the bundler as the model reads it: where, then what. */
function describe (message: Message): string {
  const where = message.location === null ? '' : `${message.location.file.replace(new RegExp(`^${SITE}:`), '')}:${String(message.location.line)}:${String(message.location.column)}: `
  return cut(`${where}${message.text}`)
}

/** The distinct problems, ours first and the bundler's own after, at most `MAX_BUILD_PROBLEMS`. */
function distinct (problems: readonly Problem[]): Problem[] {
  const seen = new Set<string>()
  const kept: Problem[] = []
  for (const problem of problems) {
    if (seen.has(problem.words)) continue
    seen.add(problem.words)
    kept.push({ kind: problem.kind, words: cut(problem.words) })
  }
  return kept.slice(0, MAX_BUILD_PROBLEMS)
}

/** Bundles `entry` of the site made of `files`, with the packages of `curated`. */
export async function runBuild (bundler: Bundler, input: { readonly entry: string, readonly files: readonly SiteFile[], readonly curated: CuratedSources }): Promise<Bundled> {
  const texts = new Map(input.files.map((file) => [file.path, file.text]))
  const curated: CuratedView = { specifiers: input.curated.specifiers, failed: input.curated.failed }
  const own: Problem[] = []
  const refuse = (problem: Problem): { errors: Array<{ text: string, pluginName: string }> } => {
    own.push(problem)
    return { errors: [{ text: problem.words, pluginName: PLUGIN }] }
  }

  const plugin: Plugin = {
    name: PLUGIN,
    setup (build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        const entry = args.kind === 'entry-point'
        const resolved = resolveImport({
          specifier: args.path,
          importer: entry ? null : args.importer,
          kind: args.kind,
          namespace: entry ? null : args.namespace === CURATED ? CURATED : SITE
        }, { files: new Set(texts.keys()), curated })
        if (resolved.kind === 'refused') return refuse(resolved.problem)
        if (resolved.kind === 'external') return { path: args.path, external: true }
        return resolved.kind === 'file' ? { path: resolved.path, namespace: SITE } : { path: resolved.specifier, namespace: CURATED }
      })
      build.onLoad({ filter: /.*/, namespace: SITE }, (args) => {
        const loader = LOADERS[extensionOf(args.path)]
        if (loader === undefined) return refuse({ kind: 'import', words: `"${args.path}" cannot be imported: a build reads .js, .jsx, .mjs, .ts, .tsx, .json, .css and .txt files only.` })
        return { contents: texts.get(args.path) ?? '', loader }
      })
      build.onLoad({ filter: /.*/, namespace: CURATED }, (args) => ({ contents: input.curated.sources.get(args.path) ?? '', loader: 'js' }))
    }
  }

  const name = baseName(input.entry).replace(/\.[^.]*$/, '')
  try {
    const result = await bundler.build({
      entryPoints: [input.entry],
      bundle: true,
      write: false,
      outfile: `${name}.js`,
      format: 'esm',
      platform: 'browser',
      target: 'es2020',
      jsx: 'transform',
      jsxFactory: 'h',
      jsxFragment: 'Fragment',
      legalComments: 'none',
      logLevel: 'silent',
      plugins: [plugin]
    })
    return {
      ok: true,
      outputs: (result.outputFiles ?? []).map((file) => ({ path: baseName(file.path), text: file.text })),
      warnings: result.warnings.map(describe).slice(0, MAX_BUILD_PROBLEMS)
    }
  } catch (error) {
    const errors = (error as { errors?: Message[] }).errors
    if (!Array.isArray(errors)) return { ok: false, problems: [{ kind: 'source', words: 'The bundler stopped without saying why.' }] }
    const theirs: Problem[] = errors.filter((message) => message.pluginName !== PLUGIN).map((message) => ({ kind: 'source', words: describe(message) }))
    return { ok: false, problems: distinct([...own, ...theirs]) }
  }
}
