// What the spec of an AI agent's reads shares: fixture websites served over TLS under names the browser maps to this computer, the shell launched over the
// scripted models and a fixture IPFS node with those names let through, and the question the browser asks when the agent composes an address read back.
import type { ElectronApplication, Page } from 'playwright'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { launchWithNode } from '../../src/packages/agent/e2e/builtin-agent-codes-support.js'
import type { CodesRun } from '../../src/packages/agent/e2e/builtin-agent-codes-support.js'
import { HOST_A, HOST_B, HOST_C, startPageServer } from './web-fetch-support.js'
import type { PageServer } from './web-fetch-support.js'

export interface ReadingRun extends CodesRun {
  /** The fixture websites and the record of every request that reached them. */
  readonly pages: PageServer
}

const NAMES = [HOST_A, HOST_B, HOST_C]

/** The launch arguments that map the fixture websites to this computer and let their certificate through. */
export const pageArgs = (pages: PageServer): string[] => {
  const rules = `--host-resolver-rules=${NAMES.map((host) => `MAP ${host} 127.0.0.1`).join(', ')}, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`
  return [rules, `--ignore-certificate-errors-spki-list=${pages.spki}`]
}

/** Tells the page reader of a running shell that the fixture websites are public names and which port they answer on. */
export async function trustPages (app: ElectronApplication, pages: PageServer): Promise<void> {
  await app.evaluate((_electron, [fixtures, port]) => {
    const hook = (globalThis as unknown as { __orivonDevWebFetch?: { fixtures: (names: string[], ports: string[], rebinding: string[]) => void } }).__orivonDevWebFetch
    if (hook === undefined) throw new Error('the page reader seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    hook.fixtures([...(fixtures as readonly string[])], [port as string], [])
  }, [NAMES, String(pages.port)] as const)
}

/** The shell with the scripted models, a fixture IPFS node and the fixture websites, whose names the browser maps to this computer and the page reader is told are public. */
export async function launchReading (): Promise<ReadingRun> {
  const pages = await startPageServer()
  let launched: CodesRun | undefined
  try {
    launched = await launchWithNode({ args: pageArgs(pages) })
    await trustPages(launched.run.app, pages)
  } catch (error) {
    await launched?.close()
    await pages.close()
    throw error
  }
  const started = launched
  return { ...started, pages, close: async () => { await started.close(); await pages.close() } }
}

/** Where the fixture websites were asked for something: the paths of the requests that reached `host`, with their queries. */
export const pathsAt = (pages: PageServer, host: string): string[] => pages.hits.filter((hit) => hit.host === host).map((hit) => hit.path)

/** The bug report's preview, as text. */
export async function reportPreview (page: Page | undefined): Promise<string> {
  return page === undefined ? '' : ((await page.locator('#report-preview').textContent()) ?? '')
}
