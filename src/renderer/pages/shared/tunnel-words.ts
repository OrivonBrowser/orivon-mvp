// The words about the tunnel integration the person made active, for the Settings page and the site-info popover alike: how it reads in a
// list of choices, what is said when it goes away, and what the person is told before the whole browser depends on it. Pure.
import type { BuiltInTunnelKind, ThirdPartyTunnelView, TunnelRemoved } from '../../../main/permissions/site-info.js'

const BUILT_IN_WORDS: Readonly<Record<BuiltInTunnelKind, string>> = { nym: 'Nym', socks5: 'your proxy' }

/** The tunnel integration as one choice reads: "Tor · from https://tor.example". */
export function installedTunnelLabel (tunnel: ThirdPartyTunnelView): string {
  return `${tunnel.name} · from ${tunnel.origin}`
}

/** What is said when the tunnel integration that sites chose is no longer the active one, and they go through a built-in tunnel again. */
export function removedTunnelWords (removed: TunnelRemoved): string {
  const now = BUILT_IN_WORDS[removed.builtIn]
  return removed.stillInstalled === true
    ? `${removed.name} is no longer your tunnel, so sites use ${now} again.`
    : `${removed.name} was removed, so sites use ${now} again.`
}

/** The question before the whole browser is made to depend on a tunnel integration: what Orivon sends for itself goes through it and through nothing else. */
export function ownRequestsWords (name: string): string {
  return `While all of Orivon's traffic goes through the default tunnel, Orivon's own requests depend on ${name}: the check for a new version of Orivon and the list that can switch integrations off go through it, and when it cannot carry them they fail, with no other tunnel and no direct connection to fall back to. A tunnel can hold back its own switch-off.`
}

/** What the page says of a tunnel integration whose connections fail: its name, and why in the words its row in Integrations gives after "Failing:". */
export function failingTunnelWords (name: string, reason: string): string {
  return `${name} is failing: ${reason}. Connections that go through it do not open until it carries one again.`
}

/** What the page says of a tunnel integration that is switched on while the default tunnel is another: the tunnel button offers it, it carries only what is sent through it, and there are two ways to make it the default. */
export function switchedOnTunnelWords (name: string): string {
  return `${name} is offered in the tunnel button but is not the default tunnel: it carries a tab or a site only when you pick it there. Choose it here, or press Make default in Integrations > Tunnel, to make it the default tunnel.`
}

/** Why the tunnel integration is failing as main described it, or null for anything else (a tunnel that works has no reason). */
export function failingReasonOf (value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/** A tunnel integration as main described it, or null for anything else. */
export function thirdPartyOf (value: unknown): ThirdPartyTunnelView | null {
  if (typeof value !== 'object' || value === null) return null
  const { name, origin } = value as { name?: unknown, origin?: unknown }
  return typeof name === 'string' && name !== '' && typeof origin === 'string' ? { name, origin } : null
}

/** The fall back from a tunnel integration as main described it, or null for anything else. */
export function removedOf (value: unknown): TunnelRemoved | null {
  if (typeof value !== 'object' || value === null) return null
  const { name, builtIn, stillInstalled } = value as { name?: unknown, builtIn?: unknown, stillInstalled?: unknown }
  if (typeof name !== 'string' || name === '' || (builtIn !== 'nym' && builtIn !== 'socks5')) return null
  return { name, builtIn, ...(stillInstalled === true ? { stillInstalled: true as const } : {}) }
}
