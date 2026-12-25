// A file the person can only read can still be picked: it opens for reading, and a write on it is 'denied'. A pick
// that fails is not listed.

import { describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, stubFs } from './index.test-helpers.js'
import type { Broker, BrokerFs } from '../broker-contracts.js'

const errno = (code: string): Error => Object.assign(new Error(code), { code })

function brokerOver (open: BrokerFs['open'], paths: readonly string[]): Broker {
  const fs: BrokerFs = { ...stubFs({}), realpathSync: (path: string) => path, open }
  const broker = createBroker(baseDeps({ fs, pickPath: async () => ({ canceled: false, paths }) }))
  void broker.registerApp(APP, manifestWith({}))
  return broker
}

const opened = (): Awaited<ReturnType<BrokerFs['open']>> => ({
  read: async () => new Uint8Array([7]),
  write: async () => { throw errno('EBADF') },
  readable: () => new ReadableStream(),
  writable: () => new WritableStream(),
  stat: async () => ({ size: 1, isFile: true, isDirectory: false, mtimeMs: 0 }),
  truncate: async () => { throw errno('EINVAL') },
  sync: async () => {},
  destroy: async () => {}
})

describe('picking a file the person can only read', () => {
  for (const code of ['EACCES', 'EPERM', 'EROFS']) {
    it(`opens it for reading where writing answers ${code}, and refuses writes as denied`, async () => {
      const flagsAsked: string[] = []
      const broker = brokerOver(async (_path, flags) => {
        flagsAsked.push(flags)
        if (flags !== 'r') throw errno(code)
        return opened()
      }, ['/media/card/photo.jpg'])

      const [file] = await broker.fs.userSelected(APP)

      expect(flagsAsked).toEqual(['r+', 'r'])
      expect(await file?.read({ position: 0, length: 1 })).toEqual(new Uint8Array([7]))
      expect((await rejection(file!.write({ position: 0, data: new Uint8Array([1]) }))).code).toBe('denied')
      expect((await rejection(file!.truncate(0))).code).toBe('denied')
      expect((await rejection(file!.writable().getWriter().write(new Uint8Array([1])))).code).toBe('denied')
      expect(await broker.app.pickedPaths(APP)).toHaveLength(1)
    })
  }

  it('lists nothing when one file of a selection cannot be opened at all', async () => {
    const broker = brokerOver(async (path) => {
      if (path.endsWith('gone')) throw errno('ENOENT')
      return opened()
    }, ['/home/u/kept', '/home/u/gone'])

    expect((await rejection(broker.fs.userSelected(APP, { multiple: true }))).code).toBe('notFound')
    expect(await broker.app.pickedPaths(APP)).toHaveLength(0)
  })
})
