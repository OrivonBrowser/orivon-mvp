// The ports of the Boltz executor, and the client of the Boltz facilitator, over the process's standards: every call is the payments principal's,
// made on behalf of the paying site. The chain is read through the Bitcoin node code the person's own nodes answer, the service through the
// Boltz node code, and the refund key and the refund signature through the wallet's Bitcoin code, which asks the person.

import { BoltzError } from '../../../payments/clients/boltz.js'
import type { BoltzCall, BoltzClient, SubmarinePair, SubmarineRequest, SubmarineSwap, SwapStatus } from '../../../payments/clients/boltz.js'
import type { BoltzPorts } from './boltz-ports.js'
import { LegError } from './executor.js'
import { PortError } from './ports.js'
import { askAs, createRouterPorts, signFailed } from './router-ports.js'
import type { RouterPortsDeps } from './router-ports.js'

const BTC_READ = 'BTC_NET_0_1_READONLY'
const BOLTZ = 'BOLTZ_NET_0_1'
const BTC_WALLET = 'BTC_0_1'
const IDLE = new AbortController().signal

const unavailable = (): PortError => new PortError('unavailable')
const codeOf = (error: unknown): string | undefined => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : undefined
}

const integer = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw unavailable()
  return value
}

const record = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unavailable()
  return value as Record<string, unknown>
}

const text = (value: unknown): string => {
  if (typeof value !== 'string') throw unavailable()
  return value
}

export function createBoltzPorts (deps: RouterPortsDeps): (origin: string) => BoltzPorts {
  const base = createRouterPorts(deps)
  return (origin) => {
    const { btc, sign } = base(origin)
    const ask = askAs(deps.callInternal, origin)
    const read = async (code: string, fn: string, args: readonly unknown[], signal: AbortSignal): Promise<unknown> => await ask(code, fn, args, signal).catch((error: unknown) => { throw error instanceof PortError ? error : unavailable() })

    return {
      btc,
      sign: {
        ...sign,
        async refundKey (index, payer, signal) {
          const key = await ask(BTC_WALLET, 'swapRefundKey', [index], signal, payer).catch(() => { throw new LegError('unavailable', 'the wallet could not give the refund key') })
          if (!(key instanceof Uint8Array) || key.length !== 33) throw new LegError('unavailable', 'the wallet did not give a refund key')
          return key
        },
        async refund (psbt, index, payer, signal, payeePath) {
          const signed = await ask(BTC_WALLET, 'signSwapRefund', payeePath === undefined ? [psbt, index] : [psbt, index, payeePath], signal, payer).catch((error: unknown) => { throw signFailed(error) }) as { txHex?: unknown } | null
          const hex = signed?.txHex
          if (typeof hex !== 'string' || !/^(?:[0-9a-f]{2})+$/.test(hex)) throw new LegError('refused', 'the wallet could not finish the refund')
          return Uint8Array.from(Buffer.from(hex, 'hex'))
        }
      },
      chain: {
        tip: async (signal) => integer(await read(BTC_READ, 'getBlockHeight', [], signal)),
        async unspent (address, signal) {
          const listed = await read(BTC_READ, 'getUTXOs', [address], signal)
          if (!Array.isArray(listed)) throw unavailable()
          return listed.map((entry) => {
            const coin = record(entry)
            return { txid: text(coin['txid']), index: integer(coin['index']), sats: integer(coin['sats']) }
          })
        },
        async history (address, signal) {
          const listed = await read(BTC_READ, 'getAddressHistory', [address], signal)
          if (!Array.isArray(listed)) throw unavailable()
          return listed.map((entry) => {
            const sats = record(entry)['sats']
            if (typeof sats !== 'number' || !Number.isSafeInteger(sats)) throw unavailable()
            const height = record(entry)['height']
            return { txid: text(record(entry)['txid']), sats, height: typeof height === 'number' && Number.isSafeInteger(height) && height > 0 ? height : null }
          })
        },
        async raw (txid, signal) {
          const found = await read(BTC_READ, 'getTransaction', [txid], signal)
          if (found === null) return null
          const bytes = record(found)['raw']
          if (!(bytes instanceof Uint8Array)) throw unavailable()
          return bytes
        }
      },
      service: {
        async status (id, signal) {
          const answer = await read(BOLTZ, 'swapStatus', [id], signal)
          return answer === null ? null : text(record(answer)['status'])
        }
      }
    }
  }
}

/** A failure of the service as the client of the facilitator tells it: a refusal of the request, or an answer that did not come. */
const serviceFailure = (error: unknown): BoltzError => error instanceof BoltzError ? error : new BoltzError(codeOf(error) === 'invalid' ? 'invalid' : 'unavailable', 'the Boltz node did not answer')

/** The facilitator's client of the service, through the Boltz node of the person's own nodes. The router's door is looked up at each call, so the client exists before the standards have started. */
export function createRouterBoltzClient (callInternal: () => RouterPortsDeps['callInternal'], origin: string): BoltzClient {
  const call = async (fn: string, args: readonly unknown[], options: BoltzCall | undefined): Promise<unknown> => {
    try {
      return await askAs(callInternal(), origin)(BOLTZ, fn, args, options?.signal ?? IDLE)
    } catch (error) {
      throw serviceFailure(error)
    }
  }
  const shaped = <T>(value: unknown): T => {
    if (typeof value !== 'object' || value === null) throw new BoltzError('unavailable', 'the Boltz node answered what is not an object')
    return value as T
  }
  return {
    pairs: async (options) => shaped<SubmarinePair>(await call('pairs', [], options)),
    createSubmarine: async (request: SubmarineRequest, options) => shaped<SubmarineSwap>(await call('createSubmarine', [request], options)),
    async swapStatus (id, options): Promise<SwapStatus | null> {
      const answer = await call('swapStatus', [id], options)
      return answer === null ? null : shaped<SwapStatus>(answer)
    }
  }
}
