// The web Worker's script of ./e2e-app-node-crypto-families.test.ts.
import { run, type Input } from './node-crypto-families-run.js'

self.onmessage = (event: MessageEvent<Input>) => { self.postMessage(run(event.data)) }
