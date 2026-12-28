// The mode of each AI agent, kept per profile in one small file beside the browser's other profile files, and in memory alone in a private session. It is
// keyed by the agent's principal, the one every part of the floors already names (the gate, the reads and Stop), and holds only what differs from the
// default: a mode that is not Manual, or the person's yes to Auto's first question. The file is read once, whatever it holds is checked, and what cannot
// be read as an entry is left out, so a damaged file never leaves an agent in a looser mode than the person set.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { DEFAULT_AGENT_MODE, isAgentMode } from './modes.js'
import type { AgentMode } from './modes.js'

const FILE_VERSION = 1

/** The most agents the file holds an entry for; an agent past it keeps the default. Provisional: one person installs a handful. */
export const MAX_MODE_AGENTS = 32

/** `unknown-mode`: not one of the four; `unknown-agent`: the registry has no AI agent under that principal; `full`: `MAX_MODE_AGENTS` entries are kept; `not-saved`: the disk refused, and nothing changed. */
export type ModeFailure = 'unknown-mode' | 'unknown-agent' | 'full' | 'not-saved'
export type ModeResult = { readonly ok: true, readonly mode: AgentMode } | { readonly ok: false, readonly reason: ModeFailure }

export interface ModeChange {
  readonly principal: Principal
  readonly mode: AgentMode
}

/** One entry as the file keeps it. */
export interface AgentModeEntry {
  readonly principal: Principal
  readonly mode: AgentMode
  /** The person answered Auto's first question for this agent with a yes. */
  readonly autoAccepted: boolean
}

export interface AgentModeStore {
  /** The mode of `principal`: the person's, or Manual. Never throws. */
  modeOf (principal: Principal): AgentMode
  /** Keeps `mode` for the AI agent `principal`. Refused for a value that is not a mode and for a principal the registry does not hold as an agent. A change is announced after it is saved. */
  setMode (principal: Principal, mode: unknown): ModeResult
  /** Whether the person accepted Auto's first question for `principal`. */
  autoAccepted (principal: Principal): boolean
  /** Records the person's yes to Auto's first question; the mode stays as it is. */
  acceptAuto (principal: Principal): ModeResult
  /** Forgets the entry of every principal `held` says is gone, so an agent installed again under the same principal starts as a new one. Returns how many entries went. */
  forgetUnless (held: (principal: Principal) => boolean): number
  /**
   * Gives `now` the mode and the yes to Auto that `was` holds, unless `now` holds an entry of its own, and forgets `was`. False when it could not be written.
   */
  move (was: Principal, now: Principal): boolean
  /** The entries kept, for the report and the tests. */
  list (): readonly AgentModeEntry[]
  /** Told after every change of a mode, with the mode now. Returns the removal. */
  onChange (listener: (change: ModeChange) => void): () => void
}

export interface AgentModeStoreOptions {
  readonly path: string
  /** Whether the registry holds an AI agent under `principal`, read at each change. */
  readonly isAgent: (principal: Principal) => boolean
  /** A private session keeps its modes in memory and reads and writes no file. */
  readonly privateSession?: boolean
}

function entryOf (value: unknown): AgentModeEntry | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.principal !== 'string' || parsePrincipal(raw.principal)?.kind !== 'integration') return undefined
  // A mode this build does not know reads as the default, and the person's yes to the question is kept.
  const mode = isAgentMode(raw.mode) ? raw.mode : DEFAULT_AGENT_MODE
  const autoAccepted = raw.autoAccepted === true
  return mode === DEFAULT_AGENT_MODE && !autoAccepted ? undefined : { principal: raw.principal, mode, autoAccepted }
}

function readAll (path: string): AgentModeEntry[] {
  if (!existsSync(path)) return []
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown, agents?: unknown }
    if (parsed.version !== FILE_VERSION || !Array.isArray(parsed.agents)) return []
    const seen = new Set<string>()
    return (parsed.agents as unknown[]).map(entryOf).filter((entry): entry is AgentModeEntry => {
      if (entry === undefined || seen.has(entry.principal)) return false
      seen.add(entry.principal)
      return true
    }).slice(0, MAX_MODE_AGENTS)
  } catch {
    return []
  }
}

export function createAgentModeStore (options: AgentModeStoreOptions): AgentModeStore {
  const isPrivate = options.privateSession === true
  let entries = isPrivate ? [] : readAll(options.path)
  const listeners = new Set<(change: ModeChange) => void>()

  const find = (principal: Principal): AgentModeEntry | undefined => entries.find((entry) => entry.principal === principal)
  const modeOf = (principal: Principal): AgentMode => find(principal)?.mode ?? DEFAULT_AGENT_MODE

  /** Replaces the entries and writes them; a write that fails puts the entries back and says so. */
  function keep (next: readonly AgentModeEntry[]): boolean {
    const before = entries
    entries = [...next]
    if (isPrivate) return true
    try {
      mkdirSync(dirname(options.path), { recursive: true })
      writeFileAtomic(options.path, JSON.stringify({ version: FILE_VERSION, agents: entries }), 0o600)
      return true
    } catch {
      entries = before
      return false
    }
  }

  function announce (change: ModeChange): void {
    for (const listener of [...listeners]) {
      try { listener(change) } catch (error) { console.error('[ai-agent] a listener of an agent mode failed:', error) }
    }
  }

  /** An entry with the default mode and no yes to Auto is no entry. */
  const without = (principal: Principal): AgentModeEntry[] => entries.filter((entry) => entry.principal !== principal)
  const withEntry = (entry: AgentModeEntry): AgentModeEntry[] => entry.mode === DEFAULT_AGENT_MODE && !entry.autoAccepted ? without(entry.principal) : [...without(entry.principal), entry]

  return {
    modeOf,
    setMode (principal, mode) {
      if (!isAgentMode(mode)) return { ok: false, reason: 'unknown-mode' }
      if (!options.isAgent(principal)) return { ok: false, reason: 'unknown-agent' }
      const held = find(principal)
      const before = held?.mode ?? DEFAULT_AGENT_MODE
      if (before === mode) return { ok: true, mode }
      if (held === undefined && mode !== DEFAULT_AGENT_MODE && entries.length >= MAX_MODE_AGENTS) return { ok: false, reason: 'full' }
      if (!keep(withEntry({ principal, mode, autoAccepted: held?.autoAccepted === true }))) return { ok: false, reason: 'not-saved' }
      announce({ principal, mode })
      return { ok: true, mode }
    },
    autoAccepted: (principal) => find(principal)?.autoAccepted === true,
    acceptAuto (principal) {
      if (!options.isAgent(principal)) return { ok: false, reason: 'unknown-agent' }
      const held = find(principal)
      if (held?.autoAccepted === true) return { ok: true, mode: held.mode }
      if (held === undefined && entries.length >= MAX_MODE_AGENTS) return { ok: false, reason: 'full' }
      const mode = held?.mode ?? DEFAULT_AGENT_MODE
      if (!keep(withEntry({ principal, mode, autoAccepted: true }))) return { ok: false, reason: 'not-saved' }
      return { ok: true, mode }
    },
    forgetUnless (held) {
      const gone = entries.filter((entry) => !held(entry.principal))
      if (gone.length === 0) return 0
      if (!keep(entries.filter((entry) => held(entry.principal)))) return 0
      for (const entry of gone) if (entry.mode !== DEFAULT_AGENT_MODE) announce({ principal: entry.principal, mode: DEFAULT_AGENT_MODE })
      return gone.length
    },
    move (was, now) {
      const held = find(was)
      if (held === undefined) return true
      const next = find(now) === undefined ? [...without(was), { ...held, principal: now }] : without(was)
      if (!keep(next)) return false
      announce({ principal: now, mode: modeOf(now) })
      return true
    },
    list: () => entries,
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
