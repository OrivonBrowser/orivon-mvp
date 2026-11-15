// What a session that follows the system is set to, and which sessions took it last. The route controller supplies the facts
// that decide whether a session may be touched and runs each set in the session's turn. A session is set once whatever the
// config is, `{ mode: 'system' }` included, because what a session has before its first set is not known to be anything: its
// requests wait for that set (`startup-hold.ts`). Pure over the calls it is handed: no `electron` value.

import type { Session } from 'electron'

/** What `setProxy` takes: Electron's own shape. */
export type SystemProxyConfig = Parameters<Session['setProxy']>[0]

/** What a session that follows the system is set to, in the words a report uses: Orivon's composed script, another script (the system's, wrapped), a copy of its rules, the bridge, the system's own config, or nothing yet. */
export type FollowKind = 'composed' | 'script' | 'copy' | 'bridge' | 'system' | 'unset'

/** How many of `kinds` are of each kind. */
export function countKinds (kinds: readonly FollowKind[]): Readonly<Record<FollowKind, number>> {
  const counts: Record<FollowKind, number> = { composed: 0, script: 0, copy: 0, bridge: 0, system: 0, unset: 0 }
  for (const kind of kinds) counts[kind] += 1
  return counts
}

export interface SystemFollowDeps<S extends object> {
  /** The config a session that follows the system gets, answered from memory. `{ mode: 'system' }` when left out or when it answers nothing. */
  readonly config?: (() => SystemProxyConfig | undefined) | undefined
  /** The composed script `config` answers with now, while it is one: a session set to that very config is on a composed script. */
  readonly composed?: (() => SystemProxyConfig | undefined) | undefined
  /** Whether `config` points a session at the bridge: a session last set to such a config is on the bridge, which carries every host the computer's setting does not let Orivon copy. */
  readonly isBridge?: ((config: SystemProxyConfig) => boolean) | undefined
  /** Runs `change`, the sending of `config` to `session`, and where `config` is the bridge's gives the session its sign-in in advance, since a request of main's own cannot sign in when the bridge asks. Rejects as `change` does. */
  readonly around?: ((session: S, config: SystemProxyConfig, change: () => Promise<void>) => Promise<void>) | undefined
  /** Sets `session` to `config`, tracked and bounded; rejects when the call fails or takes too long. */
  readonly set: (session: S, config: SystemProxyConfig) => Promise<void>
  /** Whether `session` is not to be set to the system's config now: on a front, stopped, in a tunnel of its own, or setting a proxy of its own. Read inside the session's turn. */
  readonly kept: (session: S) => boolean
  /** Runs `work` once the changes already under way to `session` are done. */
  readonly inTurn: (session: S, work: () => Promise<void>) => Promise<void>
}

export interface SystemFollow<S extends object> {
  /** Sets `session` to the config now, inside its turn: for a session that is leaving a front or the dead end. */
  put: (session: S) => Promise<void>
  /** `session` was just created and follows the system: it is set to the config one microtask on, once its maker has marked it as one that sets a proxy of its own, and is not set when it is kept. */
  adopted: (session: S) => void
  /** The config changed: `sessions` and every mirrored session are set to it where they are not kept. Resolves when every set ended, with whether all of them did so cleanly; a failed one is logged and tried again by the next call. */
  changed: (sessions: Iterable<S>) => Promise<boolean>
  /** `session` takes the config whatever else was done to it, now and at every `changed`. Rejects when the first set fails. */
  mirror: (session: S) => Promise<void>
  /** Whether `session` was last set to the composed script the config is now: where that is so, the name front carries what the session sends it. */
  composedOn: (session: S) => boolean
  /** What `session` was last set to, for the report; `unset` before its first set. */
  kindOf: (session: S) => FollowKind
}

export function createSystemFollow<S extends object> (deps: SystemFollowDeps<S>): SystemFollow<S> {
  /** The config each session took last, as JSON. */
  const took = new WeakMap<S, string>()
  const tookConfig = new WeakMap<S, SystemProxyConfig>()
  const mirrored = new Set<S>()
  const current = (): SystemProxyConfig => deps.config?.() ?? { mode: 'system' }

  const composedOn = (session: S): boolean => {
    const own = deps.composed?.()
    return own !== undefined && tookConfig.get(session) === own
  }

  async function put (session: S): Promise<void> {
    const config = current()
    const change = async (): Promise<void> => {
      await deps.set(session, config)
      took.set(session, JSON.stringify(config))
      tookConfig.set(session, config)
    }
    if (deps.around === undefined) await change()
    else await deps.around(session, config, change)
  }

  async function follow (session: S): Promise<void> {
    if (!mirrored.has(session) && deps.kept(session)) return
    const config = current()
    if (tookConfig.get(session) === config || took.get(session) === JSON.stringify(config)) return
    await put(session)
  }

  async function followInTurn (session: S): Promise<boolean> {
    try {
      await deps.inTurn(session, async () => { await follow(session) })
      return true
    } catch (error) {
      console.error('[route] could not set a session to the system\'s config:', error)
      return false
    }
  }

  return {
    put,
    adopted: (session) => {
      queueMicrotask(() => {
        void followInTurn(session) // orivon:floating-ok -- followInTurn catches everything it awaits
      })
    },
    changed: async (sessions) => (await Promise.all([...new Set([...mirrored, ...sessions])].map(followInTurn))).every(Boolean),
    mirror: async (session) => {
      mirrored.add(session)
      await deps.inTurn(session, async () => { await put(session) })
    },
    composedOn: composedOn,
    kindOf: (session) => {
      const config = tookConfig.get(session)
      if (config === undefined) return 'unset'
      if (deps.isBridge?.(config) === true) return 'bridge'
      return composedOn(session) ? 'composed' : config.mode === 'pac_script' ? 'script' : config.mode === 'fixed_servers' ? 'copy' : 'system'
    }
  }
}
