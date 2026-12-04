// What an install proves of a component before anything is written: the module is the file the declaration names, and the glue that
// runs it is jco's output that marks every asynchronous import and asks for no socket the declaration does not ask for. Reads the
// files of the verified bundle, and writes nothing.
import { createHash } from 'node:crypto'
import type { Integration } from '../../contracts/index.js'
import { gluePathOf, outputFolderOf } from '../../integrations/component-files.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { declaresSocketKind } from './declared-sockets.js'
import { glueRefusal } from '@orivon/shim/wasi-p2/glue-check.js'
import { isJcoOutput, reactorTranspileCommand, unmarkedAsyncImports } from '@orivon/shim/wasi-p2/jco-output.js'
import type { BundleFiles } from './conformance-at-install.js'
import { fileMissing, glueRefused, moduleHash } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/** The largest module and glue an install reads. */
export const MAX_COMPONENT_BYTES = 64 * 1024 * 1024
export const MAX_GLUE_BYTES = 8 * 1024 * 1024
const MAX_CORE_MODULES = 64
/** The core modules jco's glue compiles, named as quoted `.wasm` files beside it. */
const CORE_MODULE = /['"](?:\.\/)?([\w.-]+\.wasm)['"]/g

/** Whether `declaration` runs as a component whose glue is jco's output: a library's module is a shared core module, not a reactor. */
export function runsAsComponent (declaration: Integration): boolean {
  return effectiveHosting(declaration) === 'component' && declaration.type !== 'library'
}

/** Why a component declaration cannot be added, or undefined. `egress` is whether its type reaches the network by the grant of the type, which a declaration of a socket capability does as well. */
export async function checkComponent (declaration: Integration, files: BundleFiles, egress = false): Promise<RunRefusal | undefined> {
  if (!runsAsComponent(declaration)) return undefined
  const { module, hash } = declaration
  if (module === undefined || hash === undefined) return glueRefused(declaration.name, 'a component names its module and the hash of it')
  if (!module.endsWith('.wasm')) return glueRefused(module, 'a component is a .wasm file with jco\'s output beside it')
  const bytes = await files.read(module, MAX_COMPONENT_BYTES)
  if (bytes === undefined) return fileMissing(files.origin, module)
  if (createHash('sha256').update(bytes).digest('hex') !== hash) return moduleHash(module)
  const gluePath = gluePathOf(module)
  const glue = await files.read(gluePath, MAX_GLUE_BYTES)
  if (glue === undefined) return fileMissing(files.origin, gluePath)
  const text = new TextDecoder().decode(glue)
  if (!isJcoOutput(text)) return glueRefused(gluePath, 'it is not the output of jco')
  const refusal = glueRefusal(text, { egress: egress || declaresSocketKind(declaration) })
  if (refusal !== null) return glueRefused(gluePath, refusal)
  const unmarked = unmarkedAsyncImports(text, true)
  if (unmarked.length > 0) return glueRefused(gluePath, `it lowers ${unmarked.join(', ')} synchronously; transpile with ${reactorTranspileCommand(module)} (a component that exports background.run: ${reactorTranspileCommand(module, true)})`)
  const cores = [...new Set([...text.matchAll(CORE_MODULE)].map((match) => match[1] as string))]
  if (cores.length > MAX_CORE_MODULES) return glueRefused(gluePath, `it compiles more than ${String(MAX_CORE_MODULES)} core modules`)
  for (const name of cores) {
    const path = `${outputFolderOf(module)}${name}`
    if (await files.read(path, MAX_COMPONENT_BYTES) === undefined) return fileMissing(files.origin, path)
  }
  return undefined
}
