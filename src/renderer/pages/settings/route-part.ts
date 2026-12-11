// What Settings knows about the tunnel: what Nym is doing, whether a test is under way and what the last one found. The
// tests are main's (the one of Nym brings it up; the one of an address sends a SOCKS5 greeting); this keeps the answer
// for the row to draw.
import type { ThirdPartyTunnelView, TunnelRemoved } from '../../../main/permissions/site-info.js'
import type { NymState } from '../../../main/route/nym-status.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { resultOf } from '../shared/proxy-words.js'
import type { ProxyTestResult } from '../shared/proxy-words.js'
import { failingReasonOf, removedOf, thirdPartyOf } from '../shared/tunnel-words.js'
import type { SettingsPart } from './settings-parts.js'

const NYM_STATES = ['off', 'idle', 'connecting', 'ready', 'failed', 'unavailable'] as const
const CAUSES = ['not-in-build', 'proxy', 'other'] as const

/** What Nym is doing, from what main sent; anything else is read as not started. */
export function nymStateOf (value: unknown): NymState {
  if (typeof value === 'object' && value !== null) {
    const { state, reason, cause } = value as { state?: unknown, reason?: unknown, cause?: unknown }
    const known = NYM_STATES.find((candidate) => candidate === state)
    if (known === 'ready') return typeof reason === 'string' && reason !== '' ? { state: 'ready', reason } : { state: 'ready' }
    if (known === 'failed') return { state: 'failed', reason: typeof reason === 'string' ? reason : '' }
    if (known === 'unavailable') return { state: 'unavailable', cause: CAUSES.find((candidate) => candidate === cause) ?? 'other', reason: typeof reason === 'string' ? reason : '' }
    if (known !== undefined) return { state: known }
  }
  return { state: 'off' }
}

/** One site, a website or a Web3site kept offline, with a tunnel setting or storage of its own, as main lists it. */
export interface TunnelRowView {
  readonly origin: string
  readonly kind: 'app' | 'site'
  /** The tunnel the person chose for it, `off`, or none (kept only for its storage). */
  readonly entry: 'nym' | 'socks5' | 'integration' | 'off' | undefined
  readonly state: 'off' | 'no-proxy' | 'idle' | 'ok' | 'down'
  /** The profile its entry puts a website in. */
  readonly profile: 'nym' | 'socks5' | 'integration' | 'direct' | undefined
  readonly apart: boolean
  /** The profiles it has storage in. */
  readonly apartIn: readonly ('nym' | 'socks5' | 'integration' | 'direct')[]
}

/** How a sentence names a tunnel's profile and the tunnel itself. */
export const PROFILE_NAMES = { nym: 'Nym', socks5: 'proxy', integration: 'installed tunnel', direct: 'direct' } as const
const TUNNEL_NAMES = { nym: 'Nym', socks5: 'your proxy' } as const

/** What a row says about the origin's tunnel, in words that name the tunnel. `installed` is the tunnel integration that is active, `fellBackTo` the built-in tunnel a site that chose one goes through while none is. */
export function tunnelRowWords (row: TunnelRowView, installed: ThirdPartyTunnelView | null = null, fellBackTo: 'nym' | 'socks5' = 'nym'): string {
  if (row.entry === undefined) {
    const kept = row.apartIn.length === 0 ? '' : ` What it stored in your ${row.apartIn.map((profile) => PROFILE_NAMES[profile]).join(' and ')} profile is kept.`
    return `This site follows your browser's tunnel setting.${kept}`
  }
  if (row.entry === 'off') return `The tunnel is off for this site.${row.kind === 'site' ? ' It lives in your direct profile.' : ''}`
  const where = row.kind === 'site' ? ` It lives in your ${PROFILE_NAMES[row.entry]} profile.` : ''
  // The tunnel integration is whichever one is active, so a site that chose it has no tunnel of its own to name while none is.
  if (row.entry === 'integration' && installed === null) return `It chose the tunnel you installed, which is not there, so this site's traffic goes through ${TUNNEL_NAMES[fellBackTo]} until you choose again.${where}`
  const tunnel = row.entry === 'integration' ? (installed?.name ?? '') : TUNNEL_NAMES[row.entry]
  switch (row.state) {
    case 'no-proxy': return `Through ${tunnel}, but no address is set for it, so this site's traffic is stopped.${where}`
    case 'down': return `Through ${tunnel}, but it is not answering, so this site's traffic is stopped.${where}`
    case 'off':
    case 'idle':
    case 'ok': return `Through ${tunnel}: this site's traffic goes through it.${where}`
  }
}

export class RoutePart implements SettingsPart {
  /** The sites with a setting or storage of their own; null until main has answered. */
  rows: readonly TunnelRowView[] | null = null
  /** Origins whose storage is being cleared now. */
  readonly clearing = new Set<string>()
  /** Origins whose storage could not be cleared, until the next press. */
  readonly refused = new Set<string>()
  private loading = false
  private reloadAgain = false
  /** A load that was asked for by the page or by a press draws whatever it finds; one that main's push asked for draws only a change. */
  private drawAnyway = false
  /** What main answered to the last load, as one string: a load that is told the same, with nothing else moved, draws nothing. */
  private told = ''

  /** The test was pressed and main has not answered. */
  busy = false
  /** Which tunnel the test under way is of. */
  testing: 'nym' | 'socks5' | null = null
  /** What Nym is doing, kept in step with main. */
  nym: NymState = { state: 'off' }
  /** The settings file could not be used, so the whole browser is on the tunnel until the person turns that off. */
  heldOn = false
  /** The tunnel integration that is active, offered as a third choice of the default tunnel; null while none is. */
  thirdParty: ThirdPartyTunnelView | null = null
  /** Why that tunnel integration is failing, while it is; null while it works. */
  thirdPartyFailing: string | null = null
  /** The last move from a tunnel integration that went away to a built-in tunnel, while main still tells it. */
  removed: TunnelRemoved | null = null
  /** While no tunnel integration is active: the built-in tunnel its sites go through now. */
  fallbackKind: 'nym' | 'socks5' = 'nym'
  /** The choice of the third-party tunnel as the default was made and is waiting for the person to confirm it, with what that means said first. */
  confirming = false
  /** The last answer, the tunnel it was for and what that tunnel was then (Nym, or the address it asked): it is shown only while the setting still holds that. */
  last: { readonly kind: 'nym' | 'socks5', readonly subject: string, readonly result: ProxyTestResult } | null = null

  constructor (private readonly bridge: OrivonInternal, private readonly notify: () => void) {}

  async load (quiet = false): Promise<void> {
    if (!quiet) this.drawAnyway = true
    if (this.loading) { this.reloadAgain = true; return }
    this.loading = true
    let changed = false
    try {
      do {
        this.reloadAgain = false
        const reply = await this.bridge.request('route', { type: 'list' }) as { rows?: unknown } | undefined
        this.rows = Array.isArray(reply?.rows) ? reply.rows as TunnelRowView[] : []
        let answered: unknown = null
        try {
          const status = await this.bridge.request('route', { type: 'status' }) as { nym?: unknown, unreadable?: unknown, thirdParty?: unknown, thirdPartyFailing?: unknown, removed?: unknown, fallbackKind?: unknown } | undefined
          answered = status ?? null
          this.nym = nymStateOf(status?.nym)
          this.heldOn = status?.unreadable === true
          this.thirdParty = thirdPartyOf(status?.thirdParty)
          this.thirdPartyFailing = this.thirdParty === null ? null : failingReasonOf(status?.thirdPartyFailing)
          this.removed = removedOf(status?.removed)
          this.fallbackKind = status?.fallbackKind === 'socks5' ? 'socks5' : 'nym'
        } catch {
          this.nym = { state: 'off' }
          this.heldOn = false
          this.thirdParty = null
          this.thirdPartyFailing = null
          this.removed = null
          this.fallbackKind = 'nym'
        }
        // The question is about a tunnel that is no longer there.
        const asking = this.confirming
        if (this.thirdParty === null) this.confirming = false
        const told = JSON.stringify([reply ?? null, answered])
        if (told !== this.told || this.confirming !== asking) changed = true
        this.told = told
      } while (this.reloadAgain)
    } finally {
      this.loading = false
    }
    const draw = this.drawAnyway || changed
    this.drawAnyway = false
    if (draw) this.notify()
  }

  /** The test is answered to the press that asked; the list changes when a site is switched, and what Nym is doing as it changes, which main pushes. A push that leaves what the page shows as it was (a health tick) draws nothing, so a row the person is using is not drawn again under them. */
  handle (topic: string, payload: unknown): boolean {
    if (topic === 'nym.changed') {
      this.nym = nymStateOf((payload as { nym?: unknown } | null)?.nym)
      // What the page holds no longer is what main last answered, so the next load draws.
      this.told = ''
      this.notify()
      return true
    }
    if (topic !== 'route.changed') return false
    void this.load(true)
    return true
  }

  /** The installed tunnel was picked as the default: what that makes Orivon's own requests depend on is said before it is saved. */
  askThirdParty (): void {
    this.confirming = true
    this.notify()
  }

  /** The question was answered; the caller saves the choice when it was yes. */
  answerThirdParty (): void {
    this.confirming = false
    this.notify()
  }

  /** Clears a website's own storage; the row stays while the site has a setting of its own. */
  async removeStorage (origin: string): Promise<void> {
    if (this.clearing.has(origin)) return
    this.clearing.add(origin)
    this.refused.delete(origin)
    this.notify()
    try {
      const reply = await this.bridge.request('route', { type: 'removeStorage', origin }) as { ok?: unknown } | undefined
      if (reply?.ok !== true) this.refused.add(origin)
    } catch {
      this.refused.add(origin)
    } finally {
      this.clearing.delete(origin)
    }
    await this.load()
  }

  /** Tests a tunnel: `subject` is Nym, or the address saved for the proxy, which the answer is shown against; main tests what is saved, whatever the page says. */
  async test (subject: string, kind: 'nym' | 'socks5'): Promise<void> {
    if (this.busy) return
    this.busy = true
    this.testing = kind
    this.notify()
    try {
      this.last = { kind, subject, result: resultOf(await this.bridge.request('route', { type: 'test', kind })) }
    } catch {
      this.last = { kind, subject, result: { ok: false, reason: 'unreachable' } }
    } finally {
      this.busy = false
      this.testing = null
    }
    this.notify()
  }
}
