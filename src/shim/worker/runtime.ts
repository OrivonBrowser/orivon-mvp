// The Worker's entry point. It is not imported by anything: the unit suite
// bundles it into runtime.generated.json (tests/runtime-bundle.test.ts), and
// launch.ts starts every child Worker from that text through a blob: URL,
// which works whatever bundler an app uses and whatever its served CSP.

import './early-globals.js'
import type { ParentChannel } from './parent.js'
import type { ToWorker } from './protocol.js'
import { type IntegrationParent, runIntegrationComponent } from './integration-component.js'
import type { ToComponent } from './integration-component-protocol.js'
import { workerDeps } from './integration-component-runtime.js'
import { type ForkScope, runFork } from './runtime-fork.js'
import { runThread } from './runtime-thread.js'
import { runSpawn } from './runtime-spawn.js'

const scope = globalThis as unknown as ForkScope & {
  postMessage (message: unknown, transfer: Transferable[]): void
  onmessage: ((event: MessageEvent<ToWorker | ToComponent>) => void) | null
}
const handlers: Array<(message: ToWorker) => void> = []
const parent: ParentChannel = {
  post: (message, transfer = []) => { scope.postMessage(message, transfer) },
  onMessage: (handler) => { handlers.push(handler) }
}

const component: IntegrationParent = {
  post: (message) => { scope.postMessage(message, []) },
  onMessage: (handler) => { handlers.push(handler as unknown as (message: ToWorker) => void) }
}

scope.onmessage = (event) => {
  const message = event.data
  if (message.type === 'integration-component') {
    void workerDeps().then(
      async (deps) => { await runIntegrationComponent(message, component, deps) },
      (error: unknown) => { component.post({ type: 'component-failed', reason: `the component's Worker has no file system: ${String((error as Error)?.message ?? error)}` }) }
    )
    return
  }
  if (message.type === 'spawn') void runSpawn(message, parent).finally(() => { scope.close() })
  else if (message.type === 'fork') void runFork(message, parent, scope, async (url) => await import(url))
  else if (message.type === 'thread') void runThread(message, parent, scope, async (url) => await import(url))
  else for (const handler of handlers) handler(message as ToWorker)
}
