// A fixture door and the doubles around it: a Crypto whose `page` is a function the test writes, and the tools of one page's origin.
import { vi } from 'vitest'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import type { PageDoor, StandardCode } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'
import type { PlainValue } from '../../../wallet/crypto.js'
import { createDoorEvents } from '../page-door-events.js'
import { createDoorTick, createPageDoorHost } from '../page-door.js'
import type { PageDoorDeps } from '../page-door.js'
import type { HeldDoor } from '../page-doors.js'

export const ORIGIN = 'https://dapp.example'
export const CODE = 'COIN_0_1' as StandardCode
export const PRINCIPAL = 'https://coin.example#coin'

export const FIXTURE_DOOR: PageDoor = {
  name: 'FixtureProviders.Coin',
  title: 'Fixture Wallet',
  methods: ['request', 'sign', 'bit.send'],
  constants: { version: 2 },
  events: ['accountsChanged', 'disconnect'],
  failure: 'throws',
  asks: ['fixture_connect', 'sign'],
  codes: ['NET_0_1'],
  declined: { code: 4001, message: 'User rejected the request.' },
  absent: { code: 4900, message: 'No wallet.' },
  quiet: {
    answers: {
      fixture_accounts: { value: [], told: { accounts: [] } },
      fixture_chain: { read: { code: 'NET_0_1', fn: 'chainId', as: '0x-hex' }, told: 'chain' },
      fixture_network: { read: { code: 'NET_0_1', fn: 'chainId', as: 'decimal' } },
      fixture_switch: { read: { code: 'NET_0_1', fn: 'chainId', as: '0x-hex' }, named: 'chainId', value: null, error: { code: 4902, message: 'Another chain.' } },
      'bit.send': { error: { code: 4100, message: 'Not connected.' } },
      version: {}
    },
    unknown: { code: -32601, message: 'No such request.' },
    malformed: { code: -32602, message: 'Check the request.' },
    left: { events: [{ name: 'accountsChanged', value: [] }], told: { accounts: [] } }
  }
}

export const row = (door: PageDoor = FIXTURE_DOOR, more: Record<string, unknown> = {}): IntegrationEntry => ({
  id: PRINCIPAL, type: 'crypto', key: CODE, principal: PRINCIPAL, builtIn: false, state: 'on', name: 'Coin',
  declaration: { type: 'crypto', id: 'coin', codes: [CODE], uses: [{ code: 'USED_0_1', why: 'Reads.' }], page: [door] },
  ...more
}) as unknown as IntegrationEntry

export const held = (door: PageDoor = FIXTURE_DOOR): HeldDoor => ({ door, icon: '', codes: [CODE] })

export const wire = (value: PlainValue): string => encodePlain(value, 524_288) as string
export const unwire = (text: unknown): any => decodePlain(text as string, 524_288)

export function toolsOf (more: Partial<Record<keyof CompatTools, unknown>> = {}): CompatTools {
  return {
    abandoned: new AbortController().signal,
    caller: { window: () => undefined, stillOn: () => true, id: {} },
    holds: () => true,
    ask: vi.fn(async () => {}),
    call: vi.fn(async () => null),
    holdQuestion: () => () => {},
    payGrant: async () => await Promise.reject(new Error('no payment')),
    noticeSignal: () => new AbortController().signal,
    declined: () => false,
    decline: vi.fn(),
    revoke: vi.fn(() => true),
    ...more
  } as unknown as CompatTools
}

/** The tools of a page whose site holds nothing. */
export const strangerTools = (more: Parameters<typeof toolsOf>[0] = {}): CompatTools => toolsOf({ holds: () => false, ...more })

export type Step = Record<string, unknown>
export type PageFn = (event: any, state: unknown) => Step | Promise<Step>

export function world (page: PageFn, more: Partial<PageDoorDeps> = {}, door: PageDoor = FIXTURE_DOOR) {
  const entries: IntegrationEntry[] = [row(door)]
  const doors: HeldDoor[] = [held(door)]
  const events_: any[] = []
  const deps = {
    doors: () => doors,
    entries: () => entries,
    page: async (_principal: string, [code, name, event, state]: readonly unknown[]) => {
      const read = unwire(event)
      events_.push({ code, name, event: read })
      return await page(read, state === null ? null : unwire(state))
    }
  }
  const events = createDoorEvents({ tick: createDoorTick(deps), waitMs: 1_000, tickMs: 10 })
  const strike = vi.fn()
  const notice = vi.fn(async () => {})
  const disconnected = vi.fn()
  const host = createPageDoorHost({
    ...deps,
    strike,
    provided: () => true,
    groupsOf: (code) => code === CODE ? ['addresses', 'sign'] : ['read'],
    whyUnavailable: () => 'no-account',
    notice,
    keys: async () => [],
    quietRead: async () => 11_155_111,
    reads: (_code, fn) => fn === 'getAddresses',
    disconnected,
    events,
    ...more
  })
  return { host, entries, doors, events, seen: events_, strike, notice, disconnected }
}

export const request = (method: string, args: unknown[] = []) => ({ door: FIXTURE_DOOR.name, method, args })
