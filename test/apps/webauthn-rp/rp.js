// The page of the fixture relying party: the same calls a site makes, each returned as plain data for a spec to read.
const encode = (buffer) => {
  let binary = ''
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const decode = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0))
const post = async (path, body) => await (await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })).json()

/** An outcome of a promise as data: its value, the error it threw, or `pending` when it has not settled in `ms`. */
async function settle (run, ms = 5000) {
  const wait = new Promise((resolve) => { setTimeout(() => { resolve({ pending: true }) }, ms) })
  const result = Promise.resolve().then(run).then((value) => ({ ok: true, value }), (error) => ({ ok: false, name: error?.name, message: error?.message }))
  return await Promise.race([result, wait])
}

async function verifyAssertion (credential) {
  const response = credential.response
  const verdict = await post('/login/verify', {
    id: credential.id,
    rawId: encode(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: encode(response.clientDataJSON),
      authenticatorData: encode(response.authenticatorData),
      signature: encode(response.signature),
      userHandle: response.userHandle === null ? null : encode(response.userHandle)
    }
  })
  return { verdict, id: credential.id, userHandle: response.userHandle === null ? null : encode(response.userHandle) }
}

async function loginOptions (extra) {
  const options = await post('/login/options')
  return { challenge: decode(options.challenge), rpId: options.rpId, userVerification: options.userVerification, allowCredentials: [], ...extra }
}

let conditional = { state: 'idle' }
let conditionalAbort

window.rp = {
  async capabilities () {
    return {
      secure: window.isSecureContext,
      hasCredentials: typeof navigator.credentials?.create === 'function',
      hasPublicKeyCredential: typeof window.PublicKeyCredential === 'function',
      userVerifyingPlatform: await settle(() => PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()),
      conditionalMediation: await settle(() => PublicKeyCredential.isConditionalMediationAvailable()),
      clientCapabilities: typeof PublicKeyCredential.getClientCapabilities === 'function' ? await settle(() => PublicKeyCredential.getClientCapabilities()) : 'absent'
    }
  },
  async register (user = 'alice', timeoutMs = 5000) {
    const options = await post('/register/options', { user })
    const publicKey = {
      challenge: decode(options.challenge),
      rp: options.rp,
      user: { id: decode(options.user.id), name: options.user.name, displayName: options.user.displayName },
      pubKeyCredParams: options.pubKeyCredParams,
      authenticatorSelection: options.authenticatorSelection,
      excludeCredentials: options.excludeCredentials.map((entry) => ({ type: entry.type, id: decode(entry.id) })),
      attestation: options.attestation
    }
    const created = await settle(() => navigator.credentials.create({ publicKey }), timeoutMs)
    if (!created.ok) return created
    const credential = created.value
    const response = credential.response
    const verdict = await post('/register/verify', {
      user,
      id: credential.id,
      rawId: encode(credential.rawId),
      type: credential.type,
      response: { clientDataJSON: encode(response.clientDataJSON), attestationObject: encode(response.attestationObject) }
    })
    return {
      ok: true,
      verdict,
      id: credential.id,
      shape: {
        isPublicKeyCredential: credential instanceof PublicKeyCredential,
        isAttestationResponse: response instanceof AuthenticatorAttestationResponse,
        attachment: credential.authenticatorAttachment,
        transports: response.getTransports(),
        algorithm: response.getPublicKeyAlgorithm(),
        publicKeyBytes: response.getPublicKey().byteLength,
        authenticatorDataBytes: response.getAuthenticatorData().byteLength,
        json: Object.keys(credential.toJSON()).sort()
      }
    }
  },
  async login (timeoutMs = 5000) {
    const publicKey = await loginOptions()
    const got = await settle(() => navigator.credentials.get({ publicKey }), timeoutMs)
    if (!got.ok) return got
    return { ok: true, shape: { isPublicKeyCredential: got.value instanceof PublicKeyCredential, isAssertionResponse: got.value.response instanceof AuthenticatorAssertionResponse }, ...await verifyAssertion(got.value) }
  },
  async startConditional () {
    conditionalAbort = new AbortController()
    conditional = { state: 'pending' }
    const publicKey = await loginOptions()
    navigator.credentials.get({ publicKey, mediation: 'conditional', signal: conditionalAbort.signal }).then(
      async (credential) => { conditional = { state: 'answered', ...await verifyAssertion(credential) } },
      (error) => { conditional = { state: 'rejected', name: error?.name, message: error?.message } }
    )
  },
  conditionalState: () => conditional,
  abortConditional: () => { conditionalAbort?.abort() }
}
