// Asks each address built into the program for the list, and each place the list names for the package. Any of them silent is a
// failure to mend at once: the program cannot be told of another address.
//   node published.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifiedSetupList } from '../../../scripts/release/setup-list.mjs'
import { setupKeys } from '../../../scripts/release/setup-release.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..')
const addresses = [.../LISTS\[\] = \{([\s\S]*?)\};/.exec(readFileSync(join(here, '..', 'src', 'main.c'), 'utf8'))[1].matchAll(/"(https:[^"]+)"/g)].map((match) => match[1])
const keys = setupKeys(root)
const versions = new Set()
const packages = new Map()
let bad = 0
const say = (good, text) => { if (!good) bad++; console.log(`${good ? 'ok  ' : 'FAIL'}  ${text}`) }

for (const address of addresses) {
  try {
    const answer = await fetch(address, { signal: AbortSignal.timeout(60_000) })
    const body = answer.ok ? verifiedSetupList(await answer.text(), keys) : null
    const version = /^version (.+)$/m.exec(body ?? '')?.[1]
    say(body !== null, `${address}: ${answer.status}, ${version ?? 'no list signed by our keys'}`)
    if (body === null) continue
    versions.add(version)
    const size = Number(/^package \S+ (\d+) /m.exec(body)[1])
    for (const [, from] of body.matchAll(/^from (\S+)$/gm)) packages.set(from, size)
  } catch (error) { say(false, `${address}: ${error.message}`) }
}
for (const [from, size] of packages) {
  try {
    const answer = await fetch(from, { headers: { range: `bytes=${size - 1}-` }, signal: AbortSignal.timeout(120_000) })
    await answer.body?.cancel()
    say(answer.status === 206, `${from}: ${answer.status}`)
  } catch (error) { say(false, `${from}: ${error.message}`) }
}
if (versions.size > 1) console.log(`the addresses do not agree yet: ${[...versions].join(', ')}`)
process.exit(bad === 0 ? 0 : 1)
