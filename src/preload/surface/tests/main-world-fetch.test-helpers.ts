// Shared fixtures for main-world-fetch.test.ts and main-world-fetch-gc.test.ts: a read the test feeds by hand, and a page that calls `orivon.fetch` over it.
// Not *.test.ts, so vitest does not collect it as a suite.

import { installWithStreams, LIMITS, asPage, fakeBridge, fakeSocketBridgeResult } from './main-world-socket.test-helpers.js'
import type { MainWorldBridge, MainWorldFetchBridge, MainWorldFetchHead } from '../main-world-bridges.js'
import type { OrivonErrorCode } from '../../../contracts/errors.js'

export type PageResponse = Response & { checked: boolean, redirected: boolean }
export type PageFetch = (input: unknown, init?: unknown) => Promise<PageResponse>
export type Open = MainWorldBridge['fetchOpen']

/** A read the test feeds by hand: its head, the chunks and end it pushes into the body, and what the page did to it. */
export function fakeRead (head: Partial<MainWorldFetchHead> = {}): { bridge: MainWorldFetchBridge, data: (chunk: Uint8Array) => void, end: (code?: OrivonErrorCode, platformCode?: string) => void, readonly cancels: number, credited: number[] } {
  let onData: (chunk: Uint8Array) => void = () => {}
  let onEnd: (code: OrivonErrorCode | undefined, platformCode?: string) => void = () => {}
  const state = { cancels: 0 }
  const credited: number[] = []
  return {
    bridge: {
      head: { status: 200, statusText: 'OK', headers: [['content-type', 'text/plain'], ['x-a', '1'], ['x-a', '2']], url: 'https://example.com/', redirected: false, checked: false, hasBody: true, ...head },
      onData: (cb) => { onData = cb },
      onReadEnd: (cb) => { onEnd = cb },
      reportConsumed: (n) => { credited.push(n) },
      cancel: () => { state.cancels++ }
    },
    data: (chunk) => { onData(chunk) },
    end: (code, platformCode) => { onEnd(code, platformCode) },
    get cancels () { return state.cancels },
    credited
  }
}

export function pageWith (open: Open): { fetch: PageFetch, target: Record<PropertyKey, unknown> } {
  const target: Record<PropertyKey, unknown> = {}
  installWithStreams({ ...fakeBridge(fakeSocketBridgeResult()), fetchOpen: open }, LIMITS, target)
  const orivon = asPage(target.orivon) as { fetch: PageFetch }
  return { fetch: orivon.fetch, target }
}

export const text = (value: string): Uint8Array => new TextEncoder().encode(value)

/** A property a page script could plant on a platform prototype, written through `Reflect` so the call may name its key in a variable. */
export function plant (on: object, key: PropertyKey, descriptor: PropertyDescriptor): void {
  if (!Reflect.defineProperty(on, key, descriptor)) throw new Error(`the test could not plant ${String(key)}`)
}

