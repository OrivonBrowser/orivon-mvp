// What a relying party checks, in the order the WebAuthn specification gives (registration with attestation 'none', and an
// assertion), with WebCrypto doing the key import and the signature check. Each step is recorded by name so a spec can read
// which checks ran and which one stopped the ceremony.
import { createHash, webcrypto } from 'node:crypto'
import { decodeCbor } from './cbor.mjs'

const sha256 = (data) => createHash('sha256').update(data).digest()
const FLAG_UP = 0x01
const FLAG_UV = 0x04
const FLAG_AT = 0x40

class Stop extends Error {}

function recorder () {
  const checks = []
  const check = (name, ok) => {
    checks.push({ name, ok })
    if (!ok) throw new Stop(name)
  }
  const finish = (extra) => ({ ok: true, checks, ...extra })
  const fail = (error) => {
    if (error instanceof Stop) return { ok: false, failed: error.message, checks }
    checks.push({ name: 'exception', ok: false, detail: String(error?.message ?? error) })
    return { ok: false, failed: 'exception', checks }
  }
  return { check, finish, fail }
}

function clientDataOf (response, type, expected, check) {
  const raw = Buffer.from(response.clientDataJSON, 'base64url')
  const data = JSON.parse(raw.toString('utf8'))
  check('clientData.type', data.type === type)
  check('clientData.challenge', data.challenge === expected.challenge)
  check('clientData.origin', data.origin === expected.origin)
  return raw
}

function checkFlags (flags, check, needAttested) {
  check('authData.flags.up', (flags & FLAG_UP) !== 0)
  check('authData.flags.uv', (flags & FLAG_UV) !== 0)
  if (needAttested) check('authData.flags.at', (flags & FLAG_AT) !== 0)
}

/** ECDSA signatures arrive DER-encoded and WebCrypto verifies the fixed-width r||s form. */
function derToRaw (der) {
  let offset = 2
  if (der[1] & 0x80) offset += der[1] & 0x7f
  const read = () => {
    const length = der[offset + 1]
    const integer = der.subarray(offset + 2, offset + 2 + length)
    offset += 2 + length
    const stripped = integer[0] === 0 ? integer.subarray(1) : integer
    return Buffer.concat([Buffer.alloc(32 - stripped.length), stripped])
  }
  const r = read()
  const s = read()
  return Buffer.concat([r, s])
}

export async function verifyRegistration (body, expected) {
  const { check, finish, fail } = recorder()
  try {
    clientDataOf(body.response, 'webauthn.create', expected, check)
    const attestation = decodeCbor(Buffer.from(body.response.attestationObject, 'base64url')).value
    check('attestation.fmt-none', attestation.get('fmt') === 'none')
    const authData = attestation.get('authData')
    check('authData.rpIdHash', authData.subarray(0, 32).equals(sha256(expected.rpId)))
    checkFlags(authData[32], check, true)
    const idLength = authData.readUInt16BE(53)
    const credentialId = authData.subarray(55, 55 + idLength)
    check('credential.id-matches', credentialId.toString('base64url') === body.id && body.id === body.rawId)
    const cose = decodeCbor(authData, 55 + idLength).value
    check('cose.es256', cose.get(1) === 2 && cose.get(3) === -7 && cose.get(-1) === 1)
    const jwk = { kty: 'EC', crv: 'P-256', x: cose.get(-2).toString('base64url'), y: cose.get(-3).toString('base64url') }
    const key = await webcrypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    check('cose.key-imported', key !== undefined)
    return finish({ credential: { id: body.id, key, signCount: authData.readUInt32BE(33) } })
  } catch (error) {
    return fail(error)
  }
}

export async function verifyAssertion (body, expected, stored) {
  const { check, finish, fail } = recorder()
  try {
    check('credential.known', stored !== undefined)
    const clientData = clientDataOf(body.response, 'webauthn.get', expected, check)
    const authData = Buffer.from(body.response.authenticatorData, 'base64url')
    check('authData.rpIdHash', authData.subarray(0, 32).equals(sha256(expected.rpId)))
    checkFlags(authData[32], check, false)
    const signed = Buffer.concat([authData, sha256(clientData)])
    const signature = derToRaw(Buffer.from(body.response.signature, 'base64url'))
    const valid = await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, stored.key, signature, signed)
    check('signature', valid)
    const count = authData.readUInt32BE(33)
    check('signCount.increases', count === 0 || count > stored.signCount)
    return finish({ signCount: count })
  } catch (error) {
    return fail(error)
  }
}
