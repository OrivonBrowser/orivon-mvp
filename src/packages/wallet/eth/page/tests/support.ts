// The rig the specs of the Ethereum door share: a tab's tools with a world of held rows, asks and calls recorded, and the Crypto's `page` run by the stand-in for the browser over fake deps.
import { expect } from 'vitest'
import { fail } from '../../../../../broker/errors.js'
import type { CompatReply } from '../../../../../broker/transport/compat-validation.js'
import type { CompatTools } from '../../../../../broker/transport/control-ctx.js'
import { ETHEREUM_DOOR } from '../../../integration/doors.js'
import { ETH_ROWS, createDoorDriver } from '../../../tests/page-driver.js'
import { createEthPage } from '../ethereum.js'

export const ORIGIN = 'https://dapp.example'
export const MINE = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
export const OTHER = '0x1111111111111111111111111111111111111111'
export const GROUPS: Record<string, readonly string[]> = { ETH_0_1: ['addresses', 'sign', 'series'], ETH_NET_0_1_READONLY: ['read'], ETH_NET_0_1: ['read', 'broadcast'] }
export const SIGNATURE = new Uint8Array(65).fill(0xab)
export const RAW = new Uint8Array([2, 1, 2, 3])
export const HASH = `0x${'cd'.repeat(32)}`

export interface World {
  readonly held: Set<string>
  readonly asks: Array<{ codes: readonly string[], groups: readonly string[] }>
  readonly calls: Array<{ code: string, fn: string, args: readonly unknown[] }>
  readonly revoked: string[]
  /** The question places held now (a notice open). */
  readonly holds: number
  readonly abandon: AbortController
  /** Ends the notice as the question's own clock does (`noticeSignal`). */
  readonly noticeEnds: AbortController
  /** What the door recorded as declined, as `tools.decline` was told. */
  readonly declines: Array<{ codes: readonly string[], groups: readonly string[] }>
  readonly tools: CompatTools
}

export interface WorldOptions {
  readonly tab?: unknown
  /** The document in the tab that asked: the page after a reload is another document of the same tab. */
  readonly document?: unknown
  /** What the person answers; the default allows every row asked. */
  readonly ask?: (codes: readonly string[], groups: readonly string[], world: World) => Promise<void> | void
  readonly call?: (code: string, fn: string, args: readonly unknown[], world: World) => Promise<unknown> | unknown
  readonly held?: readonly string[]
  /** Another question of the frame is open, so the notice cannot take its place. */
  readonly questionOpen?: boolean
  /** Whether the tab is still on the origin; the page left when this answers false. */
  readonly stillOn?: () => boolean
  /** The visit was already declined (a Not now earlier, on this or another code). */
  readonly declined?: boolean
}

export const row = (code: string, group: string): string => `${code}/${group}`
export const CONNECTED = [row('ETH_0_1', 'addresses'), row('ETH_NET_0_1_READONLY', 'read')]

export function allowAll (codes: readonly string[], groups: readonly string[], world: World): void {
  for (const code of codes) for (const group of groups) if (GROUPS[code]?.includes(group) === true) world.held.add(row(code, group))
}

export function worldOf (options: WorldOptions = {}): World {
  const held = new Set<string>(options.held ?? [])
  const abandon = new AbortController()
  const noticeEnds = new AbortController()
  const noticeSignal = AbortSignal.any([abandon.signal, noticeEnds.signal])
  let declined = options.declined === true
  const world: { -readonly [K in keyof World]: World[K] } = { held, asks: [], calls: [], revoked: [], holds: 0, abandon, noticeEnds, declines: [], tools: undefined as unknown as CompatTools }
  world.tools = {
    abandoned: abandon.signal,
    noticeSignal: () => noticeSignal,
    declined: () => declined,
    decline: (codes, groups) => { world.declines.push({ codes, groups }); declined = true },
    caller: { window: () => undefined, stillOn: options.stillOn ?? (() => true), id: options.tab ?? 'tab', ...(options.document === undefined ? {} : { document: options.document }) },
    holds: (code, group) => held.has(row(code, group)),
    payGrant: async () => await Promise.reject(new Error('window.ethereum asks for no payment')),
    ask: async (codes, groups) => {
      world.asks.push({ codes, groups })
      await (options.ask ?? allowAll)(codes, groups, world)
    },
    call: async (code, fn, args) => {
      world.calls.push({ code, fn, args })
      if (options.call !== undefined) return await options.call(code, fn, args, world)
      if (fn === 'getAddresses') return [MINE]
      if (fn === 'signMessage' || fn === 'signTypedData') return SIGNATURE
      if (fn === 'signTransaction') return RAW
      if (fn === 'sendRawTransaction') return HASH
      return null
    },
    holdQuestion: () => { if (options.questionOpen === true) throw fail('limit', 'a question is already open for this page'); world.holds += 1; return () => { world.holds -= 1 } },
    revoke: (code, group) => { world.revoked.push(row(code, group)); return held.delete(row(code, group)) }
  }
  return world
}

export interface HandlerDeps {
  readonly chain?: (() => Promise<number>) & { readonly unreachable?: () => boolean }
  /** Told what each answer of accounts or of the chain gave a page, as the browser keeps it for the events. */
  readonly events?: { readonly told: (tab: unknown, origin: string, accounts: readonly string[]) => void, readonly toldChain: (tab: unknown, origin: string, chain: number) => void }
  /** All an answer left the page told, as the browser keeps it. */
  readonly told?: (told: Record<string, unknown>) => void
}

export function handlerOf (overrides: HandlerDeps = {}) {
  const gone: string[] = []
  const chain = overrides.chain ?? (async (): Promise<number> => await Promise.resolve(1))
  const driver = createDoorDriver({
    page: createEthPage({ chain: Object.assign(async () => await chain(), { unreachable: () => overrides.chain?.unreachable?.() === true }) }),
    coin: 'ETH_0_1',
    door: ETHEREUM_DOOR,
    rows: ETH_ROWS,
    revoked: (origin) => { gone.push(origin) },
    told: (tab, origin, told) => {
      overrides.told?.(told)
      if (Array.isArray(told['accounts'])) overrides.events?.told(tab, origin, told['accounts'] as string[])
      if (typeof told['chain'] === 'number') overrides.events?.toldChain(tab, origin, told['chain'])
    }
  })
  return { ...driver, gone }
}

export const ok = (result: unknown): CompatReply => ({ ok: true, result })
export const refused = (code: number): CompatReply => ({ ok: false, code, message: expect.any(String) as unknown as string })
