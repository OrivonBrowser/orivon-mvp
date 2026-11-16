// What the tests of the tools that read a folder of the workspace share: a site, a workspace that holds files, and the IPFS code with the call that looks at a folder.
import { IDBFactory } from 'fake-indexeddb'
import type { FunctionSpec, StandardModule } from '../../../standards/module-format.js'
import { openWorkspaceStore } from '../../workspace/store.js'
import type { WorkspaceStore } from '../../workspace/store.js'
import { moduleOf } from '../modules.js'

export const SITE = { 'index.html': '<h1>Garden notes</h1>\n<p>Tomatoes in May, beans in June.</p>\n', 'style.css': 'body { margin: 2rem }\n', 'assets/app.js': 'console.log("a secret-looking-sentinel")\n' }

export async function workspace (files: Record<string, string> = {}): Promise<WorkspaceStore> {
  const store = await openWorkspaceStore(new IDBFactory(), () => 1)
  for (const [path, text] of Object.entries(files)) await store.change(path, () => ({ ok: true, text }), { task: 't0', step: 0, note: 'seed' })
  return store
}

export const inFolder = (folder: string, files: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(files).map(([path, text]) => [`${folder}/${path}`, text]))

/** The definition of the IPFS code the agent ships with. */
export function ipfsModule (): StandardModule {
  const module = moduleOf('IPFS_0_2')
  if (module === undefined) throw new Error('the IPFS code has no definition')
  if (Object.hasOwn(module.functions, 'previewInspectFolder')) return module
  const inspect = module.functions['previewInspect'] as FunctionSpec
  return { ...module, functions: { ...module.functions, previewInspectFolder: { ...inspect, args: [{ name: 'car', type: { kind: 'bytes', maxBytes: 983_040 } }, ...inspect.args.slice(1)] } } }
}

/** The IPFS code with its call that looks at a folder removed, as a code that does not define it. */
export function withoutFolderCall (): StandardModule {
  const module = ipfsModule()
  const { previewInspectFolder: _left, ...functions } = module.functions as Record<string, FunctionSpec>
  return { ...module, functions }
}
