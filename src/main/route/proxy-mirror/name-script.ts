// The one proxy script Orivon composes for a session that follows the computer: a host on the integration path is answered with the
// name front, a host the launch rules map is `DIRECT` (a name of a developer run first of all), and every other host gets the answer
// the computer's own setting gives, as the mirror read it. The base is no proxy (or detection that finds none), a manual proxy
// translated rule by rule, or the script the computer names, wrapped. The front's answer never carries a fallback to `DIRECT`, so a
// front that is down fails the request. Pure.

import { createHash } from 'node:crypto'
import type { SystemProxyConfig } from '../system-follow.js'
import { parseBypassRules } from './bypass-rules.js'
import { manualSource } from './bypass-source.js'
import { nameTestSource } from './name-test.js'
import { listsOf } from './name-routing.js'
import type { NameRouting } from './name-routing.js'
import { pacDataUrl, wrapPacScript } from './pac-wrapper.js'
import { proxyAnswers } from './proxy-rules.js'

/** What the computer's own answer comes from: nothing (every host direct), a manual proxy, or the text of the proxy script it names. */
export type ScriptBase =
  | { readonly kind: 'direct' }
  | { readonly kind: 'manual', readonly proxyRules: string, readonly exceptions: readonly string[] }
  | { readonly kind: 'script', readonly text: string }

/** The text of the script for `base`, or undefined when a manual proxy has a rule this does not read exactly as Chromium does. */
export function nameScriptSource (base: ScriptBase, routing: NameRouting): string | undefined {
  const lists = listsOf(routing)
  if (base.kind === 'script') return wrapPacScript(base.text, lists, routing.port)
  let carried = ''
  let answer = "return 'DIRECT';"
  if (base.kind === 'manual') {
    const answers = proxyAnswers(base.proxyRules)
    const rules = parseBypassRules(base.exceptions)
    if (answers === undefined || rules === undefined) return undefined
    carried = manualSource(answers, rules)
    answer = "if (bypassed(url, host)) return 'DIRECT';\n  return answerFor(url);"
  }
  return `(function (g) {
'use strict';
${nameTestSource(lists, routing.port)}${carried}g.FindProxyForURL = function (url, host) {
  var kind = kindOf(host);
  if (kind === KIND_FRONT) return FRONT_ANSWER;
  if (kind === KIND_DIRECT) return 'DIRECT';
  ${answer}
};
})(this);
`
}

/** What a composed script is cached under: the routing, and the base by a hash when it is a script's text. */
function keyOf (base: ScriptBase, routing: NameRouting): string {
  const shown = base.kind === 'script' ? { kind: base.kind, text: createHash('sha256').update(base.text).digest('hex') } : base
  return JSON.stringify([shown, routing])
}

export interface NameComposer {
  /** The config for `base` under `routing`, from the cache when the inputs are the same; undefined when it cannot be composed. */
  readonly compose: (base: ScriptBase, routing: NameRouting) => SystemProxyConfig | undefined
  /** The routing `config` was composed under, for a config this composer made and that very object (a session set to it holds that object); undefined for any other. It outlives the cache for as long as something holds the config. */
  readonly routingOf: (config: SystemProxyConfig) => NameRouting | undefined
  /** The size in bytes of the script `config` carries, for a config this composer made. */
  readonly sizeOf: (config: SystemProxyConfig) => number | undefined
}

/** The most configs kept: a script's wrapped text is up to 8 MB. */
const KEPT = 2

export function createNameComposer (): NameComposer {
  const kept = new Map<string, SystemProxyConfig | undefined>()
  const made = new WeakMap<SystemProxyConfig, { readonly routing: NameRouting, readonly size: number }>()
  return {
    routingOf: (config) => made.get(config)?.routing,
    sizeOf: (config) => made.get(config)?.size,
    compose: (base, routing) => {
      const key = keyOf(base, routing)
      if (kept.has(key)) return kept.get(key)
      const source = nameScriptSource(base, routing)
      const config: SystemProxyConfig | undefined = source === undefined ? undefined : { mode: 'pac_script', pacScript: pacDataUrl(source) }
      if (config !== undefined && source !== undefined) made.set(config, { routing, size: source.length })
      kept.set(key, config)
      for (const oldest of kept.keys()) {
        if (kept.size <= KEPT) break
        kept.delete(oldest)
      }
      return config
    }
  }
}
