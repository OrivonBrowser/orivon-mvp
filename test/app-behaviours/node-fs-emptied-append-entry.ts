// The page of e2e-app-node-fs-emptied-append.test.ts: it opens a file that already holds text with O_TRUNC and O_APPEND
// together, writes twice and reads it back.

import * as fs from 'fs'

;(window as unknown as { probe: unknown }).probe = async (form: 'async' | 'sync', name: string): Promise<string> => {
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND
  await fs.promises.writeFile(name, 'what was there before')
  // The second write names the start of the file: an append goes to the end whatever position it names.
  if (form === 'sync') {
    const fd = fs.openSync(name, flags)
    fs.writeSync(fd, 'first,')
    fs.writeSync(fd, 'second', 0)
    fs.closeSync(fd)
  } else {
    const handle = await fs.promises.open(name, flags)
    await handle.write('first,')
    await handle.write('second', 0)
    await handle.close()
  }
  return await fs.promises.readFile(name, 'utf8')
}
