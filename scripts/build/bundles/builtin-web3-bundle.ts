// The files of the built-in web3:// integration, made for the browser to carry: the page script and the EthStorage worker, each bundled from
// src/packages/web3/integration/ into one file with nothing to load beside it, put together with the page and manifest and pinned by
// src/main/shipped-bundle/assemble.ts. The page script is run against the offline vectors of the scheme file before it is pinned, so a build
// whose page does not answer them is not made.
// electron.vite.config.ts embeds the result in the main build; a unit test builds it the same way.
import { assembleWeb3 } from '../../../src/packages/web3/main/assemble.js'
import type { EmbeddedBundle } from '../../../src/main/shipped-bundle/assemble.js'
import { schemeFile } from '../../../src/standards/schemes/index.js'
import { runSchemeConformance } from '../../../src/standards/schemes/run.js'
import { pageScript } from './page-script.js'
import { scriptImplementation } from './script-implementation.js'

export const BUILTIN_WEB3_HOST_SOURCE = 'src/packages/web3/integration/host.ts'
export const BUILTIN_WEB3_ETHSTORAGE_WORKER_SOURCE = 'src/packages/web3/integration/ethstorage-worker.ts'

/** Runs the page script's `PROTOCOL_0_1` through the offline vectors of the scheme file; throws naming each vector that fails. */
export async function checkWeb3Script (script: string): Promise<void> {
  const file = schemeFile('web3')
  if (file === undefined) throw new Error('the browser has no scheme file for web3')
  const implementation = scriptImplementation(script, 'PROTOCOL_0_1')
  const report = await runSchemeConformance(file, async (fn, args) => await implementation.call(fn, args))
  if (report.failed.length > 0 || report.answered === 0) throw new Error(`the web3:// page fails its scheme file: ${report.failed.map((failure) => `${failure.fn} (${failure.reason})`).join('; ') || 'it answered nothing'}`)
}

export async function builtinWeb3Bundle (root: string): Promise<EmbeddedBundle> {
  const host = await pageScript(root, BUILTIN_WEB3_HOST_SOURCE, 'orivonWeb3')
  await checkWeb3Script(host)
  return await assembleWeb3({ host, ethstorageWorker: await pageScript(root, BUILTIN_WEB3_ETHSTORAGE_WORKER_SOURCE, 'orivonWeb3') })
}
