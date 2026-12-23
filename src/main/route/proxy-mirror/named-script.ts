// The proxy script the system's settings name, as last fetched: when it is due again, the config made of it, and Chromium's own session made to read it
// again when its text changed. Free of Electron, over the calls it is handed.

import type { SystemProxyConfig } from '../system-follow.js'
import { withinAwake } from '../within.js'
import { CALL_MS } from './mirror-check.js'
import { mirroredScriptConfig } from './mirrored-config.js'
import type { ProxyMirrorDeps } from './mirror-types.js'

/** How long a fetched script is used before it is fetched again: Chromium notices an edit of a script at the same address very late, if ever. */
export const SCRIPT_EVERY_MS = 30 * 60_000
/** The least time between two fetches that a change in Chromium's answers, or a failed fetch, starts. */
export const SCRIPT_RECHECK_MS = 20_000
/** How long a fetch of the script may hold a pass. */
const SCRIPT_CALL_MS = 35_000

export interface NamedScript {
  /** A pass begins: it fetches and reloads once, and not again for the same difference. */
  readonly begin: () => void
  /** The text fetched from `url`, or undefined when none was. */
  readonly text: (url: string) => string | undefined
  /** The config for that text, or undefined when none was fetched. */
  readonly config: (url: string) => SystemProxyConfig | undefined
  /**
   * Fetches the script at `url` when it is due: for a new address, once its text is older than half an hour, when Chromium's answers
   * moved (an edit it noticed), when a fetch failed, or when `force` says so. A fetch that fails keeps the text for the same address.
   * When the text changed, Chromium's own session is made to read its script again, since it would not notice the edit for a long
   * time and the check would find the copy different. Resolves with whether it did.
   */
  readonly update: (url: string, force: boolean, answersMoved?: boolean) => Promise<boolean>
  /** A copy differs from Chromium's answers: its session may hold another text than the fetch did, so it is fetched once more in a pass that has not, and that session made to read it again. */
  readonly recheck: (url: string) => Promise<void>
  /** The settings name no script any more. */
  readonly drop: () => void
  /** Moves whenever the text changes, so that the pass sees a new script as a new input. */
  readonly version: () => number
  /** Another script the computer found by itself is a new input as well. */
  readonly bump: () => void
}

export function createNamedScript (deps: Pick<ProxyMirrorDeps, 'fetchScript' | 'reloadSystem'>, stopped: () => boolean): NamedScript {
  let script: { readonly url: string, readonly text: string, readonly fetchedAt: number, readonly tried: number } | undefined
  let version = 0
  /** The config made as of `version`: wrapping and encoding a megabyte takes about 160 ms of the main thread, and each attempt of each pass that is not settled asks for it. */
  let built: { readonly version: number, readonly config: SystemProxyConfig } | undefined
  let fetched = false
  let reloaded = false

  /** Makes Chromium's own session read its script again. Resolves with whether it did. */
  async function reload (): Promise<boolean> {
    if (deps.reloadSystem === undefined || stopped()) return false
    reloaded = true
    try {
      await withinAwake(deps.reloadSystem(), CALL_MS, 'Chromium did not read its script again')
      return true
    } catch {
      return false
    }
  }

  async function update (url: string, force: boolean, answersMoved = false): Promise<boolean> {
    const held = script?.url === url ? script : undefined
    const now = Date.now()
    if (deps.fetchScript === undefined) return false
    const due = held === undefined || force || now - held.fetchedAt >= SCRIPT_EVERY_MS || ((answersMoved || held.tried > held.fetchedAt) && now - held.tried >= SCRIPT_RECHECK_MS)
    if (!due) return false
    let text: string | undefined
    fetched = true
    try {
      text = await withinAwake(deps.fetchScript(url), SCRIPT_CALL_MS, 'the proxy script took too long')
    } catch {
      text = undefined
    }
    if (stopped()) return false
    if (text === undefined) {
      script = held === undefined ? undefined : { ...held, tried: now }
      return false
    }
    script = { url, text, fetchedAt: now, tried: now }
    if (text === held?.text) return false
    version += 1
    return held !== undefined && await reload()
  }

  return {
    begin: () => { fetched = false; reloaded = false },
    text: (url) => script?.url === url ? script.text : undefined,
    config: (url) => {
      if (script?.url !== url) return undefined
      if (built?.version !== version) built = { version, config: mirroredScriptConfig(script.text) }
      return built.config
    },
    update,
    recheck: async (url) => {
      if (!fetched && !reloaded) await update(url, true)
      if (!reloaded) await reload()
    },
    drop: () => { script = undefined; built = undefined },
    version: () => version,
    bump: () => { version += 1 }
  }
}
