// The proxy the start itself names (`start-proxy.ts`), read as the settings a computer's own would be: the mirror composes over them,
// checks the composed script against Chromium's answer for them, and keeps them as the plain copy, exactly as it does for the computer's.
// A bypass list is split at the separators Chromium's list parser splits it at. Pure.

import type { SystemProxyConfig } from '../system-follow.js'
import type { SystemSettings } from './settings-source.js'

const LIST_SEPARATORS = /[;,]/

/** The settings the start's config comes to: none for no proxy, a manual proxy, a script, or a search for one; `unsupported` for a config that names nothing to carry. */
export function settingsOfStart (config: SystemProxyConfig): SystemSettings {
  switch (config.mode) {
    case 'direct': return { kind: 'none' }
    case 'fixed_servers': return { kind: 'manual', proxyRules: config.proxyRules ?? '', exceptions: (config.proxyBypassRules ?? '').split(LIST_SEPARATORS).map((rule) => rule.trim()).filter((rule) => rule !== '') }
    case 'pac_script': return config.pacScript === undefined || config.pacScript === '' ? { kind: 'unsupported' } : { kind: 'script', url: config.pacScript }
    case 'auto_detect': return { kind: 'detect' }
    default: return { kind: 'unsupported' }
  }
}
