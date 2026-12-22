// The tunnels main lists, as the pages' tests hand them to a model.
import type { TunnelView } from '../../main/route/tunnel-view.js'

export const NYM: TunnelView = { key: 'nym', name: 'Nym', state: 'idle', connections: 0 }
export const PROXY_VIEW: TunnelView = { key: 'socks5', name: 'Your proxy', state: 'idle', connections: 0 }
export const TOR: TunnelView = { key: 't-tor', name: 'Tor', from: 'https://tor.example', state: 'idle', connections: 0 }

export const NYM_OFF_LINE = 'Nym is switched off in Settings.'
export const HELD_LINE = 'This private window always goes through Nym, so this choice cannot be changed.'
export const TOR_GONE_LINE = 'Tor is not available, so nothing is sent through it. Pick another tunnel.'

/** An installed tunnel that was removed, and one switched off: listed only while something chose it. */
export const TOR_GONE: TunnelView = { key: 't-tor', name: 'Tor', state: 'missing', reason: TOR_GONE_LINE, connections: 0 }
export const TOR_OFF: TunnelView = { key: 't-tor', name: 'Tor', from: 'https://tor.example', state: 'off', reason: TOR_GONE_LINE, connections: 0 }

export const VIEWS: readonly TunnelView[] = [NYM, PROXY_VIEW]
export const OFF_VIEWS: readonly TunnelView[] = [{ ...NYM, state: 'off', reason: NYM_OFF_LINE }, PROXY_VIEW]
export const WITH_TOR: readonly TunnelView[] = [...VIEWS, TOR]
