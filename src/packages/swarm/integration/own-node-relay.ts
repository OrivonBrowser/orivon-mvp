// The page's half of the person's requests about their node: it reads what the browser lends under `REQUEST_VALUE`, hands a new request to the keeper, and reports the answer with what it holds. It asks the door
// every `everyMs` while it runs, and tells the browser what it holds at its start and after each request. A request is answered once: an id it already answered is ignored, so a request that stays lent after
// its answer is not done twice. Plain TypeScript for a Chromium page.
import { OFFER_REPORT, OFFER_VALUES } from '../../../integrations/host-offer-wire.js'
import type { OwnNodeKeeper } from './own-node.js'
import { REQUEST_VALUE, reportOfView, requestOf } from './own-node-wire.js'

export interface RelayDeps {
  readonly keeper: OwnNodeKeeper
  /** The texts the browser lends now, or none when it cannot be asked. */
  readonly values: () => Promise<Readonly<Record<string, string>> | undefined>
  readonly report: (report: Record<string, string | boolean>) => Promise<void>
  readonly everyMs?: number
}

export const RELAY_EVERY_MS = 700

/** What stops the relay, and what makes it tell the browser what the page holds now (after a change no request of the person made). */
export type OwnNodeRelay = (() => void) & { readonly tell: () => Promise<void> }

/** Starts the relay. */
export function startOwnNodeRelay (deps: RelayDeps): OwnNodeRelay {
  const answered = new Set<string>()
  let busy = false
  const tell = async (id?: string, reply?: Awaited<ReturnType<OwnNodeKeeper['check']>>): Promise<void> => {
    await deps.report(reportOfView(reply?.view ?? await deps.keeper.view(), id === undefined || reply === undefined ? undefined : { id, reply })).catch(() => {})
  }
  const tick = async (): Promise<void> => {
    if (busy) return
    busy = true
    try {
      const request = requestOf((await deps.values().catch(() => undefined))?.[REQUEST_VALUE])
      if (request === undefined || answered.has(request.id)) return
      answered.add(request.id)
      const reply = request.type === 'check' ? await deps.keeper.check({ url: request.url, token: request.token })
        : request.type === 'choose' ? await deps.keeper.choose(request.node) : await deps.keeper.forget()
      await tell(request.id, reply)
    } finally {
      busy = false
    }
  }
  void tell()
  const timer = setInterval(() => { void tick() }, deps.everyMs ?? RELAY_EVERY_MS)
  return Object.assign(() => { clearInterval(timer) }, { tell: async () => { await tell() } })
}

/** The relay's reads and reports over the host's own doors. */
export const overDoors = (post: typeof fetch = fetch): Pick<RelayDeps, 'values' | 'report'> => ({
  values: async () => {
    const response = await post(OFFER_VALUES)
    return response.ok ? ((await response.json()) as { values?: Record<string, string> }).values : undefined
  },
  report: async (report) => { await post(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report }) }) }
})
