// The forked child of node-fs-picked-entry.ts.

import { errors, heard, use } from './node-fs-picked-run.js'

process.on('message', (received: unknown) => {
  const wanted = received as { root?: string }
  if (wanted.root === undefined) { process.send?.({ heard, errors }); return }
  use(wanted.root, 'fork').then((used) => { process.send?.(used) }, (error: Error) => { process.send?.({ failed: String(error) }) })
})
