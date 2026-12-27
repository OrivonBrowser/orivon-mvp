// Writes stand-in.generated.json: stand-in.c compiled by the kit of https://github.com/OrivonBrowser/orivon-shim (orivon-wasix),
// deflated, as base64.
//   PATH=<kit>/bin:$PATH node test/node-runtime/jvm-jar/build.mjs
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'

const at = (name) => fileURLToPath(new URL(name, import.meta.url))
const folder = mkdtempSync(join(tmpdir(), 'orivon-stand-in-'))
try {
  const wasm = join(folder, 'stand-in.wasm')
  execFileSync('orivon-cc', ['--orivon-build=eh', '-Oz', '-D_GNU_SOURCE', '-Wall', '-pthread', at('stand-in.c'), '-o', wasm], { stdio: 'inherit' })
  writeFileSync(at('stand-in.generated.json'), `${JSON.stringify({ java: deflateRawSync(readFileSync(wasm), { level: 9 }).toString('base64') })}\n`)
} finally {
  rmSync(folder, { recursive: true, force: true })
}
