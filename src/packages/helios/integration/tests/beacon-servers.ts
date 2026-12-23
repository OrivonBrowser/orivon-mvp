// Beacon servers for the tests of the checkpoint fetch: what each answers for its finalized header, a slot's block root and a bootstrap.
import { slotTimestamp } from '../checkpoint.js'
import { NotFoundAnswer } from '../checkpoint-fetch.js'

export const A = 'https://a.example'
export const B = 'https://b.example'
export const ROOT = '0x' + 'a'.repeat(64)
export const OTHER = '0x' + 'b'.repeat(64)
export const SLOT = 15_400_000
export const NOW = slotTimestamp(SLOT) + 3600

export function header (root = ROOT, slot: number | string = SLOT, extra: Record<string, unknown> = {}): unknown {
  return { execution_optimistic: false, finalized: true, data: { root, canonical: true, header: { message: { slot: String(slot) } } }, ...extra }
}

/** What a server answers about a slot's block root: a root, `'none'` for a slot with no block (a 404), or an Error to throw. */
export type RootAnswers = (server: string, slot: number) => string | 'none' | Error
/** What the consensus server answers to a bootstrap request for a root: the slot of its header, `'missing'` for a 404, or an Error to throw. */
export type BootstrapAnswers = (root: string) => number | 'missing' | Error

export interface World { readonly roots?: RootAnswers, readonly bootstraps?: BootstrapAnswers, readonly seen?: string[] }

/** The newest epoch's first slot holds ROOT, and the bootstrap of ROOT is served from that slot. */
export const SERVED: Required<Pick<World, 'roots' | 'bootstraps'>> = {
  roots: (_server, slot) => slot === SLOT ? ROOT : 'none',
  bootstraps: (root) => root === ROOT ? SLOT : 'missing'
}

/** Each server answers with what the table holds for its finalized header: a body, or an Error to throw. Block roots and bootstraps come from `world`. */
export function servers (table: Record<string, unknown>, world: World = SERVED): (url: string) => Promise<unknown> {
  const { roots = SERVED.roots, bootstraps = SERVED.bootstraps } = world
  return async (url) => {
    world.seen?.push(url)
    const server = Object.keys(table).find((s) => url.startsWith(s))
    if (server === undefined) throw new Error(`unexpected ${url}`)
    const path = url.slice(server.length)
    const [, last = ''] = /\/([^/]+)$/.exec(path) ?? []
    const answer = path === '/eth/v1/beacon/headers/finalized'
      ? table[server]
      : path.includes('/headers/')
        ? headerAnswer(roots(server, Number(last)), Number(last))
        : path.endsWith('/root') ? rootAnswer(roots(server, Number(path.split('/')[5]))) : bootstrapAnswer(bootstraps(last))
    if (answer instanceof Error) throw answer
    return answer
  }
}

function headerAnswer (answer: string | Error, slot: number): unknown {
  if (answer === 'none') return new NotFoundAnswer('404')
  return answer instanceof Error ? answer : header(answer, slot)
}

/** As a checkpoint server writes it: no `0x`. */
function rootAnswer (answer: string | Error): unknown {
  if (answer === 'none') return new NotFoundAnswer('404')
  return answer instanceof Error ? answer : { data: { root: answer.replace(/^0x/, '') } }
}

function bootstrapAnswer (answer: number | 'missing' | Error): unknown {
  if (answer === 'missing') return new NotFoundAnswer('404')
  return answer instanceof Error ? answer : { version: 'fulu', data: { header: { beacon: { slot: String(answer) } } } }
}
