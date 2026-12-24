// What the specs that run a small Electron app's main process share: the files a build of one serves, and finding and
// pressing what the shim draws in a closed shadow root.

import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { orivonShimPlugin, shimTsconfigRaw } from '@orivon/shim'
import esbuild from 'esbuild'
import { expect } from 'vitest'
import type { Page } from 'playwright'
import { bundleForApp } from '../node-runtime/pinned-app.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const APP_PATH = '/orivon/app/.orivon/install/app'
const inRepo = (path: string): string => fileURLToPath(new URL(path, import.meta.url))
const text = (content: string): Uint8Array => new TextEncoder().encode(content)

/** A preload of every window, and the pages later windows load, each an empty page under its title. */
export interface MoreFiles {
  readonly preload?: string
  readonly pages?: Readonly<Record<string, string>>
}

/** The files, by path from the origin's root, of a build of an app whose main process is `entry` (beside this file). */
export async function builtElectronApp (entry: string, title: string, more: MoreFiles = {}): Promise<Record<string, Uint8Array>> {
  const bundled = async (file: string, role: 'main' | 'preload'): Promise<Uint8Array> => {
    const built = await esbuild.build({
      entryPoints: [inRepo(`./${file}`)], bundle: true, platform: 'browser', format: 'iife', target: 'es2022',
      write: false, absWorkingDir: REPO_ROOT, logLevel: 'silent', tsconfigRaw: shimTsconfigRaw, plugins: [orivonShimPlugin({ modules: 'shared', role })]
    })
    return (built.outputFiles[0] as { contents: Uint8Array }).contents
  }
  const main = await bundled(entry, 'main')
  const preload = more.preload === undefined ? undefined : await bundled(more.preload, 'preload')
  const pages = Object.entries(more.pages ?? {})
  const config = {
    schema: 1,
    runtime: 'runtime.js',
    main: { url: 'main.js', format: 'iife' },
    preload: preload === undefined ? null : { url: 'preload.js', format: 'iife' },
    pages: [{ path: 'index.html', hidden: false, require: false }, ...pages.map(([path]) => ({ path, hidden: true, require: false }))],
    processes: {},
    dev: false,
    files: null,
    identity: { electron: '44.9.3', chrome: '', identify: true },
    appPath: APP_PATH,
    mainDirname: APP_PATH
  }
  const boot = await readFile(inRepo('../../node_modules/@orivon/shim/dist/electron/boot.js'), 'utf8')
  const page = (name: string): Uint8Array => text(`<!doctype html><html><head><script src="/boot.js"></script><title>${name}</title></head><body><h1>${name}</h1></body></html>`)
  return {
    '/index.html': page(title),
    ...Object.fromEntries(pages.map(([path, name]) => [`/${path}`, page(name)])),
    ...(preload === undefined ? {} : { '/preload.js': preload }),
    '/boot.js': text(`${boot}\n__orivonElectronBoot(${JSON.stringify(config)})\n`),
    '/runtime.js': await bundleForApp(inRepo('../../node_modules/@orivon/shim/src/shim/bundler/shared-runtime.ts')),
    '/main.js': main
  }
}

/** The middle of the element whose own text is `label`, in the page or in a closed shadow root of it. */
export async function placeOf (view: Page, label: string): Promise<{ x: number, y: number } | undefined> {
  const cdp = await view.context().newCDPSession(view)
  try {
    interface Node { nodeId: number, nodeType: number, nodeValue: string, backendNodeId: number, children?: Node[], shadowRoots?: Node[] }
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }) as unknown as { root: Node }
    const stack: Node[] = [root]
    while (stack.length > 0) {
      const node = stack.pop() as Node
      if (node.children?.some((child) => child.nodeType === 3 && child.nodeValue.trim() === label) === true) {
        const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: node.backendNodeId }).catch(() => ({ model: undefined }))
        const quad = model?.content
        if (quad !== undefined) return { x: ((quad[0] ?? 0) + (quad[4] ?? 0)) / 2, y: ((quad[1] ?? 0) + (quad[5] ?? 0)) / 2 }
      }
      stack.push(...node.children ?? [], ...node.shadowRoots ?? [])
    }
    return undefined
  } finally {
    await cdp.detach()
  }
}

export async function pressDrawn (view: Page, label: string): Promise<void> {
  expect(await waitFor(async () => await placeOf(view, label) !== undefined), `'${label}' is drawn`).toBe(true)
  const at = await placeOf(view, label) as { x: number, y: number }
  await view.mouse.click(at.x, at.y)
}
