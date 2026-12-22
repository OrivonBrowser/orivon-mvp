// What a bug report says of the built-in agent, which is never what it was asked or answered: whether its files are the ones the build pinned,
// how many conversations it keeps and how much space they take. The files are checked here, through the loader's own re-verification. The
// counts come from the agent's session: its hidden page writes them into a cookie of that session after each change, and the browser reads that.
import { parseUsage } from '../../packages/agent/integration/usage-cookie.js'
import { resolveVerifiedBundle } from '../../loader/serve/serve.js'
import type { AgentExportCounts, BuiltInAgentReading } from '../diagnostics/builtin-agent-reading.js'
import type { EmbeddedBundle } from '../shipped-bundle/assemble.js'
import { embeddedStorage } from '../shipped-bundle/storage.js'

export { parseUsage }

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
  /** How the saves of the workspace as a folder ended; the browser tallies them, the agent's session does not know. */
  readonly exports: () => AgentExportCounts
}

export interface BuiltInFacts {
  /** What was last read; never waits. */
  readonly reading: () => BuiltInAgentReading
  /** Reads again. */
  readonly refresh: () => Promise<void>
}

export function createBuiltInFacts (deps: BuiltInFactsDeps): BuiltInFacts {
  let held: Omit<BuiltInAgentReading, 'exports'> = { bundle: 'absent', bundleHash: null, conversations: null, storageBytes: null, tasks: null, workspace: null, builds: null, codes: null }
  return {
    reading: () => ({ ...held, exports: deps.exports() }),
    refresh: async () => {
      const bundle = await bundleStateOf(deps.bundle)
      const cookie = await deps.usageCookie()
      const usage = cookie === undefined ? null : parseUsage(cookie)
      held = { ...bundle, conversations: usage?.conversations ?? null, storageBytes: usage?.bytes ?? null, tasks: usage?.tasks ?? null, workspace: usage?.workspace ?? null, builds: usage?.builds ?? null, codes: usage?.codes ?? null }
    }
  }
}
