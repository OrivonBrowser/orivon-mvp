// The packages a site built by the agent may import: a small set shipped with the agent, each one file of an npm package pinned by the SHA-256 of its text.
// The build reads them from the worker's own script and checks each against its pin before use; a file that does not match is refused, and a build that
// imports it says so. Nothing outside this list can be imported, because a build has no network to fetch it from.
import type { CuratedSources } from './run.js'
import { sha256Hex } from './verify.js'

export interface CuratedPackage {
  /** What a site writes in its import. */
  readonly specifier: string
  /** The npm package the file comes from, and its version. */
  readonly package: string
  readonly version: string
  /** The file of that package whose text is the module, as a path inside the package. */
  readonly file: string
  readonly sha256: string
  /** Why it is in the set, in a sentence. */
  readonly why: string
}

/**
 * Provisional: two files of one package, enough for the client-side template and for what a small interactive page asks for. A new package needs a
 * reason in `why`, and a use that the practice tests show a model reaches for.
 */
export const CURATED_SET: readonly CuratedPackage[] = [
  {
    specifier: 'preact',
    package: 'preact',
    version: '10.29.8',
    file: 'dist/preact.module.js',
    sha256: 'c30e721ebfdc6e2ad4c18c14d2dfb82667829c8aec27de1207774e3fc16858a8',
    why: 'Components and rendering for a client-side page, in 4 KiB gzipped, as one self-contained module with no dependencies.'
  },
  {
    specifier: 'preact/hooks',
    package: 'preact',
    version: '10.29.8',
    file: 'hooks/dist/hooks.module.js',
    sha256: 'a6ee626f2d01570592dd569a792e3f050154aa02890eead8c223fa3ed5aa3d5a',
    why: 'State and effects inside a function component, from the same package, which imports only preact.'
  }
]

export const CURATED_SPECIFIERS: readonly string[] = CURATED_SET.map((each) => each.specifier)

/** The files of the set found in `sources` (by specifier), each kept only when its text hashes to its pin. */
export async function checkCurated (sources: Readonly<Record<string, string>>, set: readonly CuratedPackage[] = CURATED_SET): Promise<CuratedSources> {
  const usable = new Map<string, string>()
  const failed = new Set<string>()
  for (const each of set) {
    const text = sources[each.specifier]
    if (text !== undefined && await sha256Hex(text) === each.sha256) usable.set(each.specifier, text)
    else failed.add(each.specifier)
  }
  return { specifiers: set.map((each) => each.specifier), sources: usable, failed }
}
