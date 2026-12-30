// Cuts the endings the Unstoppable Domains resolver serves from Unstoppable Domains' public list, sorted by the chain that holds their names.
//   node scripts/data/unstoppable-endings/run.mjs            writes src/packages/unstoppable/integration/endings.json
//   node scripts/data/unstoppable-endings/run.mjs --check    writes nothing, prints what the list holds that the file does not and the reverse, and exits 1 on a difference
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cut, differences } from './cut.mjs'

const LIST = 'https://api.unstoppabledomains.com/resolve/supported_tlds'
const TIMEOUT_MS = 30_000
const FILE = fileURLToPath(new URL('../../../src/packages/unstoppable/integration/endings.json', import.meta.url))
const ROOT_ZONE = fileURLToPath(new URL('../../../src/protocols/iana-root-zone.json', import.meta.url))

const response = await fetch(LIST, { signal: AbortSignal.timeout(TIMEOUT_MS) })
if (!response.ok) throw new Error(`the list answered ${String(response.status)}`)
const next = cut(await response.json(), new Set(JSON.parse(readFileSync(ROOT_ZONE, 'utf8')).tlds))

if (process.argv.includes('--check')) {
  const { added, gone } = differences(JSON.parse(readFileSync(FILE, 'utf8')), next)
  console.log(`new in the list: ${added.join(' ') || 'none'}\nno longer in it: ${gone.join(' ') || 'none'}`)
  process.exitCode = added.length + gone.length === 0 ? 0 : 1
} else {
  writeFileSync(FILE, `${JSON.stringify(next, null, 2)}\n`)
  console.log(Object.entries(next.chains).map(([chain, endings]) => `${chain} ${String(endings.length)}`).join(', '))
}
