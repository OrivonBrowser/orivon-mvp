// An in-memory stand-in for the origin's private file system, with the members integration-opfs.ts uses and the errors the real one raises.
import type { OpfsDirectory, OpfsFile, OpfsWritable } from '../../integration-opfs.js'

const domError = (name: string): Error => Object.assign(new Error(name), { name })

class FakeFile implements OpfsFile {
  readonly kind = 'file'
  bytes = new Uint8Array(0)
  constructor (private readonly owner: FakeDirectory, public name: string) {}

  async getFile (): Promise<{ size: number, lastModified: number, slice: (start: number, end: number) => { arrayBuffer: () => Promise<ArrayBuffer> } }> {
    const { bytes } = this
    return { size: bytes.length, lastModified: 1000, slice: (start, end) => ({ arrayBuffer: async () => bytes.slice(start, end).buffer }) }
  }

  async createWritable (options?: { keepExistingData?: boolean }): Promise<OpfsWritable> {
    let next = options?.keepExistingData === true ? this.bytes.slice() : new Uint8Array(0)
    return {
      write: async ({ position, data }) => {
        const grown = new Uint8Array(Math.max(next.length, position + data.length))
        grown.set(next)
        grown.set(data, position)
        next = grown
      },
      truncate: async (size) => { const cut = new Uint8Array(size); cut.set(next.slice(0, size)); next = cut },
      close: async () => { this.bytes = next }
    }
  }

  async move (directory: OpfsDirectory, name: string): Promise<void> {
    const target = directory as FakeDirectory
    this.owner.files.delete(this.name)
    this.name = name
    target.files.set(name, this)
  }
}

export class FakeDirectory implements OpfsDirectory {
  readonly kind = 'directory'
  readonly files = new Map<string, FakeFile>()
  readonly directories = new Map<string, FakeDirectory>()
  constructor (private readonly owner?: FakeDirectory, public name = '') {}

  async getFileHandle (name: string, options?: { create?: boolean }): Promise<OpfsFile> {
    if (this.directories.has(name)) throw domError('TypeMismatchError')
    let file = this.files.get(name)
    if (file === undefined) {
      if (options?.create !== true) throw domError('NotFoundError')
      file = new FakeFile(this, name)
      this.files.set(name, file)
    }
    return file
  }

  async getDirectoryHandle (name: string, options?: { create?: boolean }): Promise<OpfsDirectory> {
    if (this.files.has(name)) throw domError('TypeMismatchError')
    let directory = this.directories.get(name)
    if (directory === undefined) {
      if (options?.create !== true) throw domError('NotFoundError')
      directory = new FakeDirectory(this, name)
      this.directories.set(name, directory)
    }
    return directory
  }

  async removeEntry (name: string, options?: { recursive?: boolean }): Promise<void> {
    const directory = this.directories.get(name)
    if (directory !== undefined) {
      if (!options?.recursive && (directory.files.size > 0 || directory.directories.size > 0)) throw domError('InvalidModificationError')
      this.directories.delete(name)
    } else if (!this.files.delete(name)) {
      throw domError('NotFoundError')
    }
  }

  async * keys (): AsyncGenerator<string> {
    yield * this.files.keys()
    yield * this.directories.keys()
  }

  async move (directory: OpfsDirectory, name: string): Promise<void> {
    this.owner?.directories.delete(this.name)
    this.name = name
    ;(directory as FakeDirectory).directories.set(name, this)
  }
}
