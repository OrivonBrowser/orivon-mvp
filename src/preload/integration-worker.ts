// The script every Worker that hosts an integration starts from (`/worker.js` of the page `src/main/integration-host/shared-page.ts` opens). It is built as
// a preload entry, so it is one self-contained file, and imports nothing of Electron. `integration-worker-boot.ts` is what it does.
import { bootWorker } from './integration-worker-boot.js'
import type { WorkerScope } from './integration-worker-boot.js'

bootWorker(self as unknown as WorkerScope)
