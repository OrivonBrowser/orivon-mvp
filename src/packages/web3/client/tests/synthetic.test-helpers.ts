// Small contracts for the tests, written as functions from calldata to an answer: one in each resolve mode, and the answers a mode's
// contract gives. They stand where a recorded call would, for the cases mainnet has no contract for.

import { decode } from '../abi-decode.js'
import { encode, selector } from '../abi.js'
import { fromHex, toHex, utf8 } from '../bytes.js'
import { Web3Error } from '../errors.js'
import type { Answer, Contract } from './chain.test-helpers.js'

export const MAIN = '0x1111111111111111111111111111111111111111'
export const OTHER = '0x2222222222222222222222222222222222222222'

const RESOLVE_MODE = 'dd473fae'

/** What `resolveMode()` answers. */
export type ModeAnswer = 'manual' | 'auto' | '5219' | 'empty' | 'zeros' | 'revert' | { raw: string }

export function modeAnswer (mode: ModeAnswer): Answer {
  if (mode === 'empty') return { data: new Uint8Array(0) }
  if (mode === 'zeros') return { data: new Uint8Array(32) }
  if (mode === 'revert') return { revert: new Uint8Array(0) }
  if (typeof mode === 'object') return { data: fromHex(mode.raw) }
  return { data: fromHex('0x' + toHex(utf8(mode)).padEnd(64, '0')) }
}

/** The ABI `bytes` a manual or auto contract returns. */
export const bytesAnswer = (body: string | Uint8Array): Uint8Array => encode(['bytes'], [typeof body === 'string' ? utf8(body) : body])

/** A contract that answers `resolveMode()` as given and everything else with `handle`. */
export function withMode (mode: ModeAnswer, handle: (data: Uint8Array) => Answer | Uint8Array | Promise<Answer | Uint8Array>): Contract {
  return (data) => (toHex(data.subarray(0, 4)) === RESOLVE_MODE && data.length === 4 ? modeAnswer(mode) : handle(data))
}

/** A manual-mode contract: a table from the calldata as text to the body. An unknown path answers `404`. */
export function manualContract (pages: Record<string, string | Uint8Array>, seen: string[] = []): Contract {
  return withMode('manual', (data) => {
    const path = new TextDecoder().decode(data)
    seen.push(path)
    return bytesAnswer(pages[path] ?? '404')
  })
}

export interface ResourceReply {
  readonly status?: number
  readonly body?: string | Uint8Array
  readonly headers?: Record<string, string> | readonly (readonly [string, string])[]
}
export type ResourceHandler = (resource: string[], params: [string, string][]) => ResourceReply

export const resourceAnswer = (reply: ResourceReply): Uint8Array => {
  const headers = Array.isArray(reply.headers) ? reply.headers : Object.entries(reply.headers ?? {})
  const body = typeof reply.body === 'string' ? utf8(reply.body) : reply.body ?? new Uint8Array(0)
  return encode(['uint16', 'bytes', '(string,string)[]'], [reply.status ?? 200, body, headers])
}

/** A resource-request contract: `request()` is answered by `handle`. */
export function resourceContract (handle: ResourceHandler, seen: { resource: string[], params: [string, string][] }[] = []): Contract {
  return withMode('5219', (data) => {
    const [resource, params] = decode(['string[]', '(string,string)[]'], data.subarray(4)) as [string[], [string, string][]]
    seen.push({ resource, params })
    return resourceAnswer(handle(resource, params))
  })
}

/** An auto-mode contract (it answers nothing to `resolveMode()`): each method is a function from the decoded arguments to the raw answer. */
export function autoContract (methods: Record<string, { types: string[], answer: (...args: unknown[]) => Uint8Array | Answer }>, seen: string[] = []): Contract {
  return withMode('empty', (data) => {
    if (data.length === 0) {
      seen.push('')
      return methods['']?.answer() ?? { revert: new Uint8Array(0) }
    }
    for (const [name, method] of Object.entries(methods)) {
      if (name === '') continue
      const signature = `${name}(${method.types.join(',')})`
      if (toHex(data.subarray(0, 4)) === toHex(selector(signature))) {
        seen.push(signature)
        return method.answer(...decode(method.types, data.subarray(4)))
      }
    }
    return { revert: new Uint8Array(0) }
  })
}

/** The `Error(string)` revert of a contract. */
export const reasonRevert = (message: string): Answer => ({ revert: fromHex('0x08c379a0' + toHex(encode(['string'], [message]))) })

export const word = (n: number | bigint): string => BigInt.asUintN(256, BigInt(n)).toString(16).padStart(64, '0')
export const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

/** The Web3Error a promise ends with, or a failure of the test when it does not fail. */
export async function failure (work: Promise<unknown> | (() => unknown)): Promise<Web3Error> {
  try {
    await (typeof work === 'function' ? work() : work)
  } catch (error) {
    if (error instanceof Web3Error) return error
    throw error
  }
  throw new Error('did not fail')
}

/** The Web3Error a synchronous function throws, or a failure of the test when it does not throw. */
export function thrown (work: () => unknown): Web3Error {
  try {
    work()
  } catch (error) {
    if (error instanceof Web3Error) return error
    throw error
  }
  throw new Error('did not throw')
}
