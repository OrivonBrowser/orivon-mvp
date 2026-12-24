// The forked child of node-fs-disk-entry.ts.

import { observe, type Form } from './node-fs-disk-run.js'

process.on('message', (received: unknown) => {
  const wanted = received as { form: Form, dir: string }
  observe(wanted.form, wanted.dir).then((seen) => { process.send?.(seen) }, (error: Error) => { process.send?.({ failed: String(error) }) })
})
