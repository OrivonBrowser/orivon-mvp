// What the specs of an installed Account that signs a series of Ethereum transactions share: the key of the Account's device, which the fixture Account
// (test/apps/integrations/test-account/) is given to serve, the signing the device would do for each request of a call, and the reads of what the Account was asked.
// The fixture holds no key: the spec plays the device, so the spec decides what the Account answers, an honest signature or a lie.
import { hex } from '@scure/base'
import type { ElectronApplication } from 'playwright'
import { privateKeyToAccount } from 'viem/accounts'
import { derivePrivateKey, derivePublicKey } from '../../src/packages/coin-lib/keys/hd.js'
import { seedFromPhrase } from '../../src/packages/coin-lib/keys/mnemonic.js'
import { signEthPayload } from '../../src/packages/coin-lib/sign-payloads/eth-sign.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { seam } from './channel-support.js'

/** The phrase of the Account's device: a BIP-39 test vector that no other spec holds a key of. */
const DEVICE_PHRASE = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
const SEED = seedFromPhrase(DEVICE_PHRASE)?.seed ?? new Uint8Array()

/** The path of the one address of the site: the first of the Ethereum account the Account serves. */
export const DEVICE_PATH = 'm/44\'/60\'/0\'/0/0'
const DEVICE_KEY = derivePrivateKey(SEED, DEVICE_PATH) ?? new Uint8Array()
/** The address the device signs from, lower case as the chain fixture names a sender. */
export const DEVICE_ADDRESS = privateKeyToAccount(`0x${hex.encode(DEVICE_KEY)}`).address.toLowerCase()

/** One request the host of the Account was asked to sign, as its page reports it. */
export interface AskedToSign { readonly path: string, readonly payloadType: string, readonly payload: string, readonly context: Record<string, string> }

interface Reported { readonly ethereum: { readonly asked: AskedToSign[], readonly askedMany: AskedToSign[][], readonly answered: string[] } }

/** Gives the host of the Account the key it serves, which is the device's public key at the path of the site's address. */
export async function giveDeviceKey (app: ElectronApplication, principal: string): Promise<void> {
  await seam(app, 'start', principal)
  await seam(app, 'call', principal, 'accountEthereum', { keys: { [DEVICE_PATH]: hex.encode(derivePublicKey(SEED, DEVICE_PATH) ?? new Uint8Array()) } })
}

async function reported (app: ElectronApplication, principal: string): Promise<Reported['ethereum']> {
  return (await seam<Reported>(app, 'call', principal, 'accountState')).ethereum
}

/** The requests the host was asked to sign one at a time, in order. */
export async function askedOne (app: ElectronApplication, principal: string): Promise<AskedToSign[]> {
  return (await reported(app, principal)).asked
}

/** The calls the host was asked to sign several requests in, in order, each as its list of requests. */
export async function askedMany (app: ElectronApplication, principal: string): Promise<AskedToSign[][]> {
  return (await reported(app, principal)).askedMany
}

/** Waits for the `count`th call for several signatures the host was asked, and returns its requests. */
export async function waitAskedMany (app: ElectronApplication, principal: string, count: number): Promise<AskedToSign[]> {
  let found: AskedToSign[] | undefined
  const seen = await waitFor(async () => {
    found = (await askedMany(app, principal))[count - 1]
    return found !== undefined
  }, 30_000)
  if (!seen || found === undefined) throw new Error(`the Account was not asked for several signatures at call ${String(count)}`)
  return found
}

/** What the device signs for `request`: the signature of the key at its path over the digest its payload type defines, as the hex the host answers. */
export function deviceSigns (request: Pick<AskedToSign, 'payloadType' | 'payload'>): string {
  const signature = signEthPayload(request.payloadType, hex.decode(request.payload), DEVICE_KEY)
  if (signature === null) throw new Error('the device could not sign a payload the browser sent')
  return hex.encode(signature)
}

/** The payload types of the requests the host answered with a signature the spec gave, in order: a request the call's end had already cut short is among them when the host was set to answer after it. */
export async function answeredOne (app: ElectronApplication, principal: string): Promise<string[]> {
  return (await reported(app, principal)).answered
}

/** What the host answers to the request for one signature it waits for: the hex of the signature. */
export async function answerOne (app: ElectronApplication, principal: string, answer: string): Promise<void> {
  await seam(app, 'call', principal, 'accountEthereum', { answer })
}

/** What the host answers to the call for several signatures it waits for: one signature as hex for each request. */
export async function answerMany (app: ElectronApplication, principal: string, answers: readonly string[]): Promise<void> {
  await seam(app, 'call', principal, 'accountEthereum', { answers })
}

/** Plays the device of the Account for the request it is asked next, after the `since` it had been asked before: waits for it, signs it as the device would and answers. Returns the request. */
export async function deviceSignsOne (app: ElectronApplication, principal: string, since: number): Promise<AskedToSign> {
  const seen = await waitFor(async () => (await askedOne(app, principal)).length > since, 30_000)
  const asked = (await askedOne(app, principal))[since]
  if (!seen || asked === undefined) throw new Error('the Account was never asked for a signature')
  await answerOne(app, principal, deviceSigns(asked))
  return asked
}

/** How often the device that is played in the background looks for a request it was not asked before. */
const DEVICE_POLL_MS = 150

/** A device played in the background (`playDevice`): `signed` counts the requests it answered; `stop` ends it, and waits for the look it was making. */
export interface PlayedDevice {
  readonly signed: () => number
  readonly stop: () => Promise<void>
}

/**
 * Plays the device of the Account for every request it is asked from now on, one call at a time: a call for several signatures and a request for one are each answered with
 * the signatures the device's key gives, as soon as the host reports them, so a spec that walks a flow meets no pause for the device. A spec that wants the device to lie,
 * be slow or answer after the call is over plays it by hand (`answerOne`, `answerMany`) instead; two calls asked at once are not told apart here.
 */
export async function playDevice (app: ElectronApplication, principal: string): Promise<PlayedDevice> {
  const start = await reported(app, principal)
  let doneOne = start.asked.length
  let doneMany = start.askedMany.length
  let signed = 0
  let running = true
  const loop = (async () => {
    while (running) {
      try {
        const now = await reported(app, principal)
        // A host that restarted lists nothing asked again: its asks are counted from its start.
        if (now.askedMany.length < doneMany) doneMany = 0
        if (now.asked.length < doneOne) doneOne = 0
        const many = now.askedMany[doneMany]
        const one = now.asked[doneOne]
        if (many !== undefined) {
          doneMany += 1
          await answerMany(app, principal, many.map(deviceSigns))
          signed += many.length
        } else if (one !== undefined) {
          doneOne += 1
          await answerOne(app, principal, deviceSigns(one))
          signed += 1
        }
      } catch {
        // The browser is closing, or the host is not up yet: the next look tells.
      }
      await delay(DEVICE_POLL_MS)
    }
  })()
  return { signed: () => signed, stop: async () => { running = false; await loop } }
}
