import { spawnSync } from 'node:child_process'
import { chmodSync, closeSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { installNow } from '../waiting.js'
import type { Install } from '../waiting.js'
import { folderIn, makeFolders } from '../folder.js'
import { fakeMachine, temp } from './world.js'

describe('the shell that waits for the .deb helper', () => {
  // The helper waits for every Orivon process to end, so the shell that waits for it holds nothing of the browser's.
  it.skipIf(process.platform !== 'linux')('keeps none of the files the browser had open', () => {
    const root = temp()
    const folder = folderIn(root)
    makeFolders(folder)
    const machine = fakeMachine()
    installNow(
      { folder, place: { target: '/opt/Orivon', shape: 'folder' }, machine, log: () => {} } as unknown as Install,
      { version: '2.0.0', kind: 'deb', target: '/opt/Orivon', attempts: 0, package: 'orivon_2.0.0_amd64.deb' },
      undefined
    )
    const [started] = machine.started
    if (started === undefined) throw new Error('nothing was started')

    // In place of pkexec: what the shell that started it has open.
    const seen = join(root, 'seen')
    const pkexec = join(root, 'pkexec')
    writeFileSync(pkexec, `#!/bin/sh\nls /proc/$PPID/fd > '${seen}'\n`)
    chmodSync(pkexec, 0o755)
    const args = started.args.map((argument) => argument === '/usr/bin/pkexec' ? pkexec : argument)

    // Handed down on descriptors 3 and 37, as a browser's sockets are.
    const held = openSync(join(root, 'held'), 'w')
    try {
      const stdio: ('ignore' | number)[] = Array.from({ length: 38 }, () => 'ignore')
      stdio[3] = held
      stdio[37] = held
      expect(spawnSync(started.command, args, { stdio }).status).toBe(0)
    } finally {
      closeSync(held)
    }
    expect(readFileSync(seen, 'utf8').trim().split('\n').sort()).toEqual(['0', '1', '2'])
  })
})
