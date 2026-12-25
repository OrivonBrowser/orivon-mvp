// What the page of e2e-app-bare-worker.test.ts uses of `bare-sidecar`, which the build answers with `orivon-bare-wasm`'s own.
declare module 'bare-sidecar' {
  import type { Duplex, Readable, Writable } from 'node:stream'
  export default class Sidecar extends Duplex {
    constructor (entry: string, args?: readonly string[], options?: { stdio?: 'pipe' | 'inherit' | 'ignore' })
    readonly stdin: Writable | null
    readonly stdout: Readable | null
    readonly stderr: Readable | null
    kill (signal?: string): boolean
  }
}
