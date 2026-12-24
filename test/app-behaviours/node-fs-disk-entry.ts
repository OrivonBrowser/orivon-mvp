// The page of e2e-app-node-fs-on-disk.test.ts: it runs ./node-fs-disk-run.ts itself, or has a thread or a fork run it.

import { fork } from 'child_process'
import * as fs from 'fs'
import { Worker } from 'worker_threads'
import { list, observe, statOf, type Form } from './node-fs-disk-run.js'

const elsewhere = async (where: 'thread' | 'fork', form: Form, dir: string): Promise<unknown> => await new Promise((resolve, reject) => {
  if (where === 'thread') {
    const thread = new Worker('/thread.js')
    thread.on('message', (seen) => { resolve(seen); void thread.terminate() })
    thread.on('error', reject)
    thread.postMessage({ form, dir })
  } else {
    const child = fork('/child.js')
    child.on('message', (seen) => { resolve(seen); child.kill() })
    child.on('error', reject)
    child.send({ form, dir })
  }
})

;(window as unknown as { probe: unknown }).probe = {
  mark: async (name: string) => { await fs.promises.writeFile(name, 'marker') },
  list,
  stat: statOf,
  run: async (where: 'page' | 'thread' | 'fork', form: Form, dir: string) => where === 'page' ? await observe(form, dir) : await elsewhere(where, form, dir)
}
