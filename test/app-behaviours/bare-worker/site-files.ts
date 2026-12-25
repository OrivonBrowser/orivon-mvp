// The site of a page with a Bare worker: `orivon-bare-wasm`'s own plugin lays out the program and the worker's bundle and
// says which packages the page's code loads, as `orivon-sdk build` does with it. For e2e-app-bare-worker.test.ts and
// scripts/qa/udp-speed-probe.mjs.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { LIMITS } from '../../../src/contracts/index.js'
import { bundleForApp } from '../../node-runtime/pinned-app.js'

const NAME = 'orivon-bare-wasm'
const ENTRY = 'workers/main.js'
const ADDRESS = `/orivon-plugins/${NAME}/`

export interface BareSources {
  /** A checkout of the package: its `plugin/` and `packaging/`. */
  readonly plugin: string
  /** A checkout that built the program, for the JavaScript of the add-ons the worker loads. */
  readonly build: string
  /** `bare.wasm`, with `linked.json` and `packages/` beside it. */
  readonly wasm: string
}

interface PluginSetup {
  readonly imports: Readonly<Record<string, string | { readonly file: string, readonly since?: number }>>
  readonly deferAddons: readonly string[]
  build: () => Promise<{ readonly files?: Readonly<Record<string, string | Uint8Array>>, readonly findings: ReadonlyArray<{ readonly level: string, readonly file: string, readonly what: string }> }>
}

/** The files of the site: `page` bundled as `/app.js`, and what the plugin writes for the one worker `worker`. */
export async function siteFiles ({ plugin, build, wasm }: BareSources, worker: string, page: string): Promise<Record<string, Uint8Array>> {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-bare-'))
  try {
    execFileSync('node', [join(build, 'tests/lay-modules.mjs'), dir, 'bare-fs', 'udx-native', 'rocksdb-native', 'b4a'], { stdio: 'pipe' })
    mkdirSync(join(dir, 'workers'))
    copyFileSync(worker, join(dir, ENTRY))
    // The package as it is installed; a link, so that its own dependencies resolve from the checkout.
    mkdirSync(join(dir, 'node_modules', NAME), { recursive: true })
    copyFileSync(join(plugin, 'packaging/package.template.json'), join(dir, 'node_modules', NAME, 'package.json'))
    symlinkSync(join(plugin, 'plugin'), join(dir, 'node_modules', NAME, 'plugin'))

    const loaded = await import(/* @vite-ignore */ pathToFileURL(join(plugin, 'plugin/index.js')).href) as { default: { setup: (app: object) => PluginSetup | Promise<PluginSetup> } }
    const setup = await loaded.default.setup({
      dir,
      mode: 'build',
      options: { entries: [ENTRY] },
      env: { ORIVON_BARE_PROGRAM: wasm },
      address: ADDRESS,
      appPath: '/orivon/app',
      scratch: join(dir, '.orivon/plugins', NAME),
      limits: LIMITS,
      sources: () => []
    })
    const made = await setup.build()
    if (made.files === undefined) throw new Error(made.findings.map((one) => `${one.level} ${one.file} ${one.what}`).join('\n'))
    const files: Record<string, Uint8Array> = {}
    for (const [name, value] of Object.entries(made.files)) files[`${ADDRESS}${name}`] = typeof value === 'string' ? readFileSync(value) : value
    files['/app.js'] = await bundleForApp(page, 'iife', { replace: setup.imports, deferAddons: setup.deferAddons })
    return files
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
