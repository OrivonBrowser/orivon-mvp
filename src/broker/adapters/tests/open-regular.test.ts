import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nodeFs } from '../node-fs-adapter.js'
import { openRegular, openRegularSync } from '../open-regular.js'

// A named pipe is something an app's picked folder can hold. Windows keeps none in a folder.
describe.skipIf(process.platform === 'win32')('a named pipe in a folder', () => {
  const pipe = async (): Promise<string> => {
    const path = join(await mkdtemp(join(tmpdir(), 'orivon-pipe-')), 'pipe')
    execFileSync('mkfifo', [path])
    return path
  }

  it('is refused without waiting for its other end, however it is asked for', async () => {
    const fs = nodeFs(await mkdtemp(join(tmpdir(), 'orivon-nodefs-')))
    const path = await pipe()
    await expect(fs.readFile(path)).rejects.toMatchObject({ code: 'invalid' })
    await expect(fs.open(path, 'r')).rejects.toMatchObject({ code: 'invalid' })
    await expect(fs.open(path, 'r+')).rejects.toMatchObject({ code: 'invalid' })
    // With nobody reading it, opening to write fails in the system itself.
    await expect(fs.writeFile(path, new Uint8Array(1))).rejects.toThrow()
    expect(() => fs.sync?.writeFile(path, new Uint8Array(1))).toThrow()
    expect(() => openRegularSync(path, 'r')).toThrow('not a regular file')
  })

  it('leaves an ordinary file and a folder to open as before', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'orivon-pipe-'))
    const path = join(folder, 'file')
    await writeFile(path, 'x')
    for (const [target, flags] of [[path, 'r'], [path, 'a+'], [folder, 'r']] as const) await (await openRegular(target, flags)).close()
    await expect(openRegular(path, 'wx')).rejects.toMatchObject({ code: 'EEXIST' })
  })
})
