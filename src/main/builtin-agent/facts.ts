// What a bug report says of the built-in agent, which is never what it was asked or answered: whether its files are the ones the build pinned,
// how many conversations it keeps and how much space they take. The files are checked here, through the loader's own re-verification. The
// counts come from the agent's session: its hidden page writes them into a cookie of that session after each change, and the browser reads that.
import { resolveVerifiedBundle } from '../../loader/serve/serve.js'
import type { BuiltInAgentReading } from '../diagnostics/diagnostics-facts.js'
import type { EmbeddedBundle } from './assemble.js'
import { embeddedStorage } from './bundle-storage.js'

/** The counts a cookie value states, or null for any other value: the page wrote it, so it is read as untrusted text. */
export function parseUsage (value: string): { readonly conversations: number, readonly bytes: number } | null {
  const match = /^(\d{1,9}):(\d{1,12})$/.exec(value)
  return match === null ? null : { conversations: Number(match[1]), bytes: Number(match[2]) }
}

/** Whether the files the browser carries still hash to the pin made when it was built. Never throws. */
export async function bundleStateOf (read: () => EmbeddedBundle): Promise<Pick<BuiltInAgentReading, 'bundle' | 'bundleHash'>> {
  let bundle: EmbeddedBundle
  try {
    bundle = read()
  } catch {
    return { bundle: 'absent', bundleHash: null }
  }
  const resolved = await resolveVerifiedBundle(embeddedStorage(bundle), bundle.origin)
  return { bundle: resolved.ok && resolved.pin.bundleHash === bundle.bundleHash ? 'matched' : 'mismatch', bundleHash: bundle.bundleHash }
}

export interface BuiltInFactsDeps {
  readonly bundle: () => EmbeddedBundle
  /** The cookie value the agent's session holds, or undefined when there is none or the session has never been made. */
  readonly usageCookie: () => Promise<string | undefined>
}

export interface BuiltInFacts {
  /** What was last read; never waits. */
  readonly reading: () => BuiltInAgentReading
  /** Reads again. */
  readonly refresh: () => Promise<void>
}

export function createBuiltInFacts (deps: BuiltInFactsDeps): BuiltInFacts {
  let held: BuiltInAgentReading = { bundle: 'absent', bundleHash: null, conversations: null, storageBytes: null }
  return {
    reading: () => held,
    refresh: async () => {
      const bundle = await bundleStateOf(deps.bundle)
      const cookie = await deps.usageCookie()
      const usage = cookie === undefined ? null : parseUsage(cookie)
      held = { ...bundle, conversations: usage?.conversations ?? null, storageBytes: usage?.bytes ?? null }
    }
  }
}
