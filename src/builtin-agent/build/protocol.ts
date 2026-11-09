// The messages the agent's hidden page and its build worker send each other, and the parsers that read them. Each side reads the other's message
// as untrusted data: a malformed message is dropped, never half-believed.
import { MAX_BUILD_PROBLEMS, MAX_PROBLEM_CHARS } from './bounds.js'
import type { Problem } from './resolve.js'

export interface SiteFile {
  /** Relative to the site's folder (a request) or to its output folder (an answer). */
  readonly path: string
  readonly text: string
}

export interface BuildRequest {
  readonly type: 'build'
  readonly id: number
  /** The file to bundle, relative to the site's folder. */
  readonly entry: string
  readonly files: readonly SiteFile[]
}

export type BuildReply =
  | { readonly type: 'built', readonly id: number, readonly outputs: readonly SiteFile[], readonly warnings: readonly string[] }
  | { readonly type: 'failed', readonly id: number, readonly problems: readonly Problem[] }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function filesOf (value: unknown): SiteFile[] | null {
  if (!Array.isArray(value)) return null
  const files: SiteFile[] = []
  for (const item of value) {
    if (!isObject(item) || typeof item['path'] !== 'string' || typeof item['text'] !== 'string') return null
    files.push({ path: item['path'], text: item['text'] })
  }
  return files
}

export function parseBuildRequest (data: unknown): BuildRequest | null {
  if (!isObject(data) || data['type'] !== 'build' || typeof data['id'] !== 'number' || typeof data['entry'] !== 'string') return null
  const files = filesOf(data['files'])
  return files === null ? null : { type: 'build', id: data['id'], entry: data['entry'], files }
}

const KINDS: ReadonlySet<unknown> = new Set(['import', 'check', 'source'])

function problemsOf (value: unknown): Problem[] | null {
  if (!Array.isArray(value)) return null
  const problems: Problem[] = []
  for (const item of value.slice(0, MAX_BUILD_PROBLEMS)) {
    if (!isObject(item) || !KINDS.has(item['kind']) || typeof item['words'] !== 'string') return null
    problems.push({ kind: item['kind'] as Problem['kind'], words: item['words'].slice(0, MAX_PROBLEM_CHARS) })
  }
  return problems
}

export function parseBuildReply (data: unknown): BuildReply | null {
  if (!isObject(data) || typeof data['id'] !== 'number') return null
  if (data['type'] === 'failed') {
    const problems = problemsOf(data['problems'])
    return problems === null ? null : { type: 'failed', id: data['id'], problems }
  }
  if (data['type'] !== 'built') return null
  const outputs = filesOf(data['outputs'])
  const warnings = data['warnings']
  if (outputs === null || !Array.isArray(warnings) || !warnings.every((each) => typeof each === 'string')) return null
  return { type: 'built', id: data['id'], outputs, warnings: (warnings as string[]).slice(0, MAX_BUILD_PROBLEMS).map((each) => each.slice(0, MAX_PROBLEM_CHARS)) }
}
