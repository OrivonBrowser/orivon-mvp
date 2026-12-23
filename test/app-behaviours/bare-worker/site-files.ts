// The `bare/` folder a site with a Bare worker ships, laid out from a checkout that built the program. For
// e2e-app-bare-worker.test.ts and scripts/qa/udp-speed-probe.mjs.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The program, one bundle of `worker` (its path), and worker.json naming both. */
export function siteFiles (build: string, wasm: string, worker: string): Record<string, Uint8Array> {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-bare-'))
  try {
    execFileSync('node', [join(build, 'tests/lay-modules.mjs'), dir, 'bare-fs', 'udx-native', 'rocksdb-native', 'b4a'], { stdio: 'pipe' })
    copyFileSync(worker, join(dir, 'worker.js'))
    execFileSync('node', [join(build, 'src/.bundler/node_modules/cmake-bare-bundle/bundle.js'), join(dir, 'worker.js'), join(dir, 'worker.bundle'), join(build, 'bare/addons.json'), 'wasix-wasm32', '0', '0'], { cwd: dir, stdio: 'pipe' })
    const program = readFileSync(wasm)
    const bundle = readFileSync(join(dir, 'worker.bundle'))
    const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')
    const named = { format: 1, program: { path: 'bare.wasm', sha256: sha256(program) }, entries: { 'workers/main.js': { path: 'workers/main.js.bundle', sha256: sha256(bundle) } }, bare: '1.40.2' }
    return {
      '/bare/worker.json': new TextEncoder().encode(JSON.stringify(named)),
      '/bare/bare.wasm': program,
      '/bare/workers/main.js.bundle': bundle
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
