// Gnosis Chain's light client in Node, from the files of `resources/gnosis-light-client` (or the folder `ORIVON_GNOSIS_LIGHT_CLIENT_DIR` names), for the recording a person makes by
// hand (`test/web3/record-gnosis-answers.test.ts`). The verifier host starts no such client: the Helios package's page loads the same files and starts it in the browser.
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { ClientFactory } from '../../src/protocols/verifier-host/light-client/client-factories.js'
import { GNOSIS_FRAME } from '../../src/protocols/verifier-host/light-client/clock.js'
import { glueOf, startGnosisClient } from '../../src/protocols/verifier-host/light-client/gnosis-build.js'
import type { Glue } from '../../src/protocols/verifier-host/light-client/gnosis-build.js'

export function gnosisNodeFactory (): ClientFactory {
  const directory = process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR'] ?? resolve(import.meta.dirname, '../../resources/gnosis-light-client')
  let loaded: Promise<Glue> | undefined
  const load = async (): Promise<Glue> => {
    const glue = await readFile(join(directory, 'index.js'))
    const wasm = await readFile(join(directory, 'index_bg.wasm'))
    // The name the clock looks for in a stack, to know that Helios is the one asking the time, is a parameter of the module's URL.
    const module = glueOf(await import(/* @vite-ignore */ `data:text/javascript;name=${GNOSIS_FRAME};base64,${glue.toString('base64')}`) as unknown)
    module.initSync({ module: await WebAssembly.compile(new Uint8Array(wasm)) })
    return module
  }
  return async (options) => startGnosisClient(await (loaded ??= load()), options)
}
