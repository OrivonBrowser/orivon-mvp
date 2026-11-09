// The built-in agent's bundle, put together the way any site's would be: its files, the manifest that declares the agent, the bundle
// hash of all of them, and the pin that records the hash and every file's digest. The build runs this once and embeds the result in the
// browser (embedded.ts); nothing here reads a disk. Unit tests run it over scripts of their own.
import { bundleTree } from '../../broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../../broker/policy/canonical-path.js'
import { fromBundleTree } from '../../broker/policy/pin.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import { AGENT_ORIGIN, AGENT_VERSION, BUILD_WORKER_PATH, agentManifest } from '../../builtin-agent/declaration.js'
import { HOST_PAGE, PANEL_CSS, PANEL_PAGE } from '../../builtin-agent/pages.js'

/** What the build leaves in the browser: the files as text, by canonical path, the hash they were pinned under, and the pin itself. */
export interface EmbeddedBundle {
  readonly origin: string
  readonly bundleHash: string
  readonly pin: PinRecord
  readonly files: Readonly<Record<string, string>>
}

/** The scripts the build made from `host.ts`, `panel.ts` and `build/worker.ts`. */
export interface AgentScripts {
  readonly host: string
  readonly panel: string
  /** The build worker the hidden page starts to bundle a site. */
  readonly worker: string
}

export async function assembleBundle (scripts: AgentScripts): Promise<EmbeddedBundle> {
  const pages: Record<string, string> = { '/index.html': HOST_PAGE, '/panel.html': PANEL_PAGE, '/panel.css': PANEL_CSS, '/host.js': scripts.host, '/panel.js': scripts.panel, [BUILD_WORKER_PATH]: scripts.worker }
  const files: Record<string, string> = { ...pages, [MANIFEST_PATH]: agentManifest(Object.keys(pages).map((path) => path.slice(1))) }
  const encoder = new TextEncoder()
  const tree = await bundleTree(Object.entries(files).map(([path, text]) => ({ path, content: encoder.encode(text) })))
  // A fixed time: the same files always make the same pin, byte for byte.
  return { origin: AGENT_ORIGIN, bundleHash: tree.root, pin: fromBundleTree(AGENT_ORIGIN, tree.root, tree.assets, AGENT_VERSION, 0), files }
}
