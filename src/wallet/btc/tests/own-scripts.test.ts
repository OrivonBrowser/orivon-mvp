import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { parseBtcPath, type BtcPath } from '../btc-paths.js'
import { ownScripts } from '../own-scripts.js'
import { BIP84, BIP86, ownScript, publicKeyAt } from './psbt-fixtures.js'

const request = (path: string): BtcPath => parseBtcPath(path) as BtcPath
const read = (schemes: string[] = []) => async (scheme: string, path: string): Promise<Uint8Array | null> => { schemes.push(`${scheme} ${path}`); return publicKeyAt(path) }
const texts = (scripts: Uint8Array[]): string[] => scripts.map((script) => hex.encode(script))

describe('the scripts a person owns for a request', () => {
  it('are the receive and the change script of the request\'s index, and the receive script of each index given beside it', async () => {
    const found = await ownScripts(request(BIP84(3)), read(), [7, 9])
    expect(texts(found)).toEqual([BIP84(3), BIP84(3, 1), BIP84(7), BIP84(9)].map((path) => hex.encode(ownScript(path, 'p2wpkh'))))
  })

  it('are of the request\'s own kind, coin and account, read through the Account with the scheme of the purpose', async () => {
    const asked: string[] = []
    const found = await ownScripts(request(BIP86(2, 0, 1)), read(asked), [5])
    expect(texts(found)).toEqual([BIP86(2, 0, 1), BIP86(2, 1, 1), BIP86(5, 0, 1)].map((path) => hex.encode(ownScript(path, 'p2tr'))))
    expect(asked).toEqual([BIP86(2, 0, 1), BIP86(2, 1, 1), BIP86(5, 0, 1)].map((path) => `secp256k1-schnorr ${path}`))
  })

  it('leave out a script whose key the Account does not give, and list a script once', async () => {
    const some = async (_scheme: string, path: string): Promise<Uint8Array | null> => (path === BIP84(3, 1) ? null : publicKeyAt(path))
    expect(texts(await ownScripts(request(BIP84(3)), some, [3, 3]))).toEqual([BIP84(3)].map((path) => hex.encode(ownScript(path, 'p2wpkh'))))
    expect(await ownScripts(request(BIP84(3)), async () => null)).toEqual([])
  })
})
