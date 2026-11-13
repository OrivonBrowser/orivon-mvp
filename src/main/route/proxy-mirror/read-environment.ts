// What Chromium's environment reader makes of the environment, for a computer whose desktop gives Chromium no proxy setting (XFCE,
// LXQt, any other, or none). `auto_proxy` is read as Chromium reads it, ahead of every other variable. The manual variables
// (`http_proxy` and the like) are not copied: they are `unsupported`, which the bridge carries where it listens and the system's own
// config does where it does not, and a computer that sets none of the names Chromium reads has no proxy. Pure.

import type { SystemSettings } from './settings-source.js'

type Environment = Readonly<Record<string, string | undefined>>

/** The manual proxy variables Chromium's Linux environment reader takes, in the spellings it tries. A name Chromium reads and this lacks would be composed as no proxy, so the list errs wide. */
const MANUAL_VARIABLES = ['all_proxy', 'http_proxy', 'https_proxy', 'ftp_proxy', 'socks_proxy', 'SOCKS_SERVER'] as const

/** Chromium's `Environment::GetVar`: the name as written, else its upper-case spelling. A variable that is set and empty is set, and shadows the other spelling. */
function variable (env: Environment, name: string): string | undefined {
  return env[name] ?? env[name.toUpperCase()]
}

/** Whether `env` sets a manual proxy variable to something: Chromium takes one that is empty for none. */
export function environmentSetsManualProxy (env: Environment): boolean {
  return MANUAL_VARIABLES.some((name) => (variable(env, name) ?? '').trim() !== '')
}

/** Whether `env` sets any variable Chromium's environment reader looks at for a proxy, `auto_proxy` included even when empty (that is detection). */
export function environmentSetsProxy (env: Environment): boolean {
  return variable(env, 'auto_proxy') !== undefined || environmentSetsManualProxy(env)
}

/**
 * What the environment comes to. `auto_proxy` comes first: set and empty is automatic detection, and anything else is the address of
 * a script when Chromium can parse it as one, else no proxy (a path or an address with no scheme gives a configuration with nothing
 * in it, and a request goes direct). Without it, a manual variable is `unsupported`, and no variable at all is no proxy.
 */
export function environmentSettings (env: Environment): SystemSettings {
  const value = variable(env, 'auto_proxy')
  if (value === undefined) return environmentSetsManualProxy(env) ? { kind: 'unsupported' } : { kind: 'none' }
  if (value === '') return { kind: 'detect' }
  return URL.canParse(value) ? { kind: 'script', url: value } : { kind: 'none' }
}

/** A reader for `environmentSettings`. The environment cannot change in a running process, so it is read once. */
export function environmentReader (env: Environment): () => Promise<SystemSettings> {
  const settings = environmentSettings(env)
  return () => Promise.resolve(settings)
}
