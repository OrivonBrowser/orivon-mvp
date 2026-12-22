// What Settings knows about the tunnels: one row for each, the sites with a setting or storage of their own, whether a test is under way and what the last one found. The rows and the tests are
// main's (a test of the person's address sends a SOCKS5 greeting; a test of a tunnel opens a connection through it); this keeps the answers for the page to draw.
import type { TunnelDescription } from '../../../main/route/route-domain.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { resultOf } from '../shared/proxy-words.js'
import type { ProxyTestResult } from '../shared/proxy-words.js'
import type { SettingsPart } from './settings-parts.js'

export type Tunnel = TunnelDescription

/** A test's answer: a proxy's greeting, the built-in tunnel's own, or whether an installed tunnel carried a connection. */
export type TunnelTestResult = ProxyTestResult | { readonly tunnel: true, readonly ok: boolean }

const STATES = ['idle', 'connecting', 'ready', 'failing', 'off', 'missing', 'no-address'] as const

/** The tunnels main sent; an entry that is not one is left out. */
export function tunnelsOf (value: unknown): readonly Tunnel[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown): Tunnel[] => {
    const tunnel = entry as Partial<Tunnel> | null
    if (typeof tunnel?.key !== 'string' || typeof tunnel.name !== 'string' || !(STATES as readonly unknown[]).includes(tunnel.state)) return []
    return [{
      key: tunnel.key,
      name: tunnel.name,
      state: tunnel.state as Tunnel['state'],
      installed: tunnel.installed === true,
      isDefault: tunnel.isDefault === true,
      connections: typeof tunnel.connections === 'number' ? tunnel.connections : 0,
      ...(typeof tunnel.row === 'string' ? { row: tunnel.row } : {}),
      ...(typeof tunnel.from === 'string' ? { from: tunnel.from } : {}),
      ...(typeof tunnel.reason === 'string' ? { reason: tunnel.reason } : {})
    }]
  })
}

function testResultOf (reply: unknown): TunnelTestResult {
  const answer = reply as { tunnel?: unknown, ok?: unknown } | undefined
  return answer?.tunnel === true ? { tunnel: true, ok: answer.ok === true } : resultOf(reply)
}

/** One site, a website or a Web3site kept offline, with a tunnel setting or storage of its own, as main lists it. */
export interface TunnelRowView {
  readonly origin: string
  readonly kind: 'app' | 'site'
  /** The key of the tunnel the person chose for it, `off`, or none (kept only for its storage). */
  readonly entry: string | undefined
  readonly state: 'off' | 'no-proxy' | 'idle' | 'ok' | 'down'
  /** The profile its entry puts a website in: a tunnel's key, or `direct`. */
  readonly profile: string | undefined
  readonly apart: boolean
  /** The profiles it has storage in. */
  readonly apartIn: readonly string[]
}

/** How a sentence names the tunnel `key`: the person's own address is "your proxy", a key with no row "a tunnel that was removed". */
export function tunnelName (key: string, tunnels: readonly Tunnel[]): string {
  if (key === 'socks5') return 'your proxy'
  const tunnel = tunnels.find((each) => each.key === key)
  return tunnel === undefined || tunnel.state === 'missing' && tunnel.row === undefined ? 'a tunnel that was removed' : tunnel.name
}

/** How a sentence names the profile a tunnel's websites live in. */
export function profileName (profile: string, tunnels: readonly Tunnel[]): string {
  if (profile === 'direct') return 'direct'
  if (profile === 'socks5') return 'proxy'
  const tunnel = tunnels.find((each) => each.key === profile)
  return tunnel?.row === undefined ? 'removed tunnel\'s' : tunnel.name
}

/** What a row says about the origin's tunnel, in words that name the tunnel. A tunnel that is gone or off stops the site: the words say so and where to pick another. */
export function tunnelRowWords (row: TunnelRowView, tunnels: readonly Tunnel[]): string {
  if (row.entry === undefined) {
    const kept = row.apartIn.length === 0 ? '' : ` What it stored in your ${row.apartIn.map((profile) => profileName(profile, tunnels)).join(' and ')} profile is kept.`
    return `This site follows your browser's tunnel setting.${kept}`
  }
  if (row.entry === 'off') return `The tunnel is off for this site.${row.kind === 'site' ? ' It lives in your direct profile.' : ''}`
  const where = row.kind === 'site' ? ` It lives in your ${profileName(row.entry, tunnels)} profile.` : ''
  const tunnel = tunnels.find((each) => each.key === row.entry)
  const name = tunnelName(row.entry, tunnels)
  if (row.entry !== 'socks5' && (tunnel === undefined || tunnel.state === 'off' || tunnel.state === 'missing')) {
    const gone = tunnel?.state === 'off' ? 'it is switched off' : 'it is not there'
    return `Through ${name}, but ${gone}, so this site's traffic is stopped. Choose another from the tunnel button in the address bar.${where}`
  }
  switch (row.state) {
    case 'no-proxy': return `Through ${name}, but no address is set for it, so this site's traffic is stopped.${where}`
    case 'down': return `Through ${name}, but it is not answering, so this site's traffic is stopped.${where}`
    case 'off':
    case 'idle':
    case 'ok': return `Through ${name}: this site's traffic goes through it.${where}`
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
  /** The key of the tunnel the test under way is of. */
  testing: string | null = null
  /** The tunnels, the default first. */
  tunnels: readonly Tunnel[] = []
  /** The settings file could not be used, so the whole browser is on the tunnel until the person turns that off. */
  heldOn = false
  /** The key of an installed tunnel picked as the default, waiting for the person to confirm what that means. */
  confirming: string | null = null
  /** The last answer, the tunnel it was for and what that tunnel was then (its key, or the address it asked): it is shown only while that still holds. */
  last: { readonly key: string, readonly subject: string, readonly result: TunnelTestResult } | null = null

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
          const status = await this.bridge.request('route', { type: 'status' }) as { tunnels?: unknown, unreadable?: unknown } | undefined
          answered = status ?? null
          this.tunnels = tunnelsOf(status?.tunnels)
          this.heldOn = status?.unreadable === true
        } catch {
          this.tunnels = []
          this.heldOn = false
        }
        // The question is about a tunnel that is no longer there.
        const asking = this.confirming
        if (!this.tunnels.some((tunnel) => tunnel.key === asking)) this.confirming = null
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

  /** The test is answered to the press that asked; the list and the tunnels change as main pushes. A push that leaves what the page shows as it was (a health tick) draws nothing, so a row the person is using is not drawn again under them. */
  handle (topic: string, _payload?: unknown): boolean {
    if (topic !== 'route.changed' && topic !== 'nym.changed') return false
    void this.load(true)
    return true
  }

  /** An installed tunnel was picked as the default: what that makes Orivon's own requests depend on is said before it is saved. */
  askInstalled (key: string): void {
    this.confirming = key
    this.notify()
  }

  /** The question was answered; the caller saves the choice when it was yes. */
  answerInstalled (): void {
    this.confirming = null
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

  /** Tests a tunnel: `subject` is its key, or the address saved for the proxy, which the answer is shown against; main tests what it holds, whatever the page says. */
  async test (subject: string, key: string): Promise<void> {
    if (this.busy) return
    this.busy = true
    this.testing = key
    this.notify()
    try {
      this.last = { key, subject, result: testResultOf(await this.bridge.request('route', { type: 'test', kind: key })) }
    } catch {
      this.last = { key, subject, result: { ok: false, reason: 'unreachable' } }
    } finally {
      this.busy = false
      this.testing = null
    }
    this.notify()
  }
}
