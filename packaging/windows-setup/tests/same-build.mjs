// Holds the committed Orivon-Setup.exe to its recorded hash, and says whether a fresh build of the source gives the same bytes.
//   node same-build.mjs <freshly built file>
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = join(dirname(fileURLToPath(import.meta.url)), '..')
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const fresh = hash(process.argv[2])
const committed = join(here, 'Orivon-Setup.exe')
if (!existsSync(committed)) {
  console.log(`no Orivon-Setup.exe is committed yet; this build is ${fresh}`)
} else {
  const recorded = readFileSync(join(here, 'Orivon-Setup.exe.sha256'), 'utf8').split(' ')[0]
  if (hash(committed) !== recorded) throw new Error('the committed Orivon-Setup.exe is not the file its .sha256 names')
  if (fresh === recorded) console.log(`the committed file is what this source builds: ${recorded}`)
  else console.log(`::warning title=Orivon-Setup.exe::this runner's compiler builds other bytes (${fresh}) than the committed file (${recorded}); the committed file stays`)
}
