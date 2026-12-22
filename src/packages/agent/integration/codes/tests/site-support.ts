// What the tests of the tools that read a folder of the workspace share: a site and a workspace that holds files.
import { IDBFactory } from 'fake-indexeddb'
import { openWorkspaceStore } from '../../workspace/store.js'
import type { WorkspaceStore } from '../../workspace/store.js'

export const SITE = { 'index.html': '<h1>Garden notes</h1>\n<p>Tomatoes in May, beans in June.</p>\n', 'style.css': 'body { margin: 2rem }\n', 'assets/app.js': 'console.log("a secret-looking-sentinel")\n' }

export async function workspace (files: Record<string, string> = {}): Promise<WorkspaceStore> {
  const store = await openWorkspaceStore(new IDBFactory(), () => 1)
  for (const [path, text] of Object.entries(files)) await store.change(path, () => ({ ok: true, text }), { task: 't0', step: 0, note: 'seed' })
  return store
}

export const inFolder = (folder: string, files: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(files).map(([path, text]) => [`${folder}/${path}`, text]))
