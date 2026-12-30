// Makes the two key pairs of a test run: <folder>/test-keys.h for the build, <folder>/first.pem and spare.pem to sign lists with.
import { generateKeyPairSync } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
const row = (key) => `{ ${[...key].join(', ')} }`
const pairs = [0, 1].map(() => generateKeyPairSync('ed25519'))
const rows = pairs.map(({ publicKey }) => row(publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)))
writeFileSync(join(dir, 'test-keys.h'), `static const uint8_t TRUSTED_KEYS[2][32] = {\n  ${rows.join(',\n  ')}\n};\n`)
pairs.forEach(({ privateKey }, index) => writeFileSync(join(dir, `${['first', 'spare'][index]}.pem`), privateKey.export({ type: 'pkcs8', format: 'pem' })))
