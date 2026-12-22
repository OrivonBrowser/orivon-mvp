// Run by scripts/build/shipped-code.mjs with the Electron binary as Node, whose V8 is the one that loads the bundle
// (and whose Node reads the TypeScript imported below): `compile-bundle.mjs <bundle>` writes its compiled form beside it.
import { makeShippedCode } from '../../src/main/launch/shipped-code.ts'

const [filename] = process.argv.slice(2)
if (filename === undefined) throw new Error('usage: compile-bundle.mjs <bundle>')
console.log(`[orivon] compiled code of ${filename}: ${String(makeShippedCode(filename))} bytes`)
