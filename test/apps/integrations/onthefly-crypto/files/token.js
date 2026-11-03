// The site's own token support, as a page: it answers TOKEN_0_1@tokensite.eth with keys and signatures that come from the person's account. It is
// never added to the browser; the person lets it run for this site alone, and lets it use an account the first time it asks for one.
const OWN_PATH = "m/44'/9999'/0'/0/0"
const DIGEST = new Uint8Array(32).fill(7)

const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

async function account (context) {
  const [handle] = await context.use(['ACCOUNT_0_1'])
  if (handle === null) throw Object.assign(new Error('no account'), { code: 'unavailable' })
  return handle
}

const outcome = async (work) => {
  try {
    return await work()
  } catch (error) {
    return `error:${error.code || 'failed'}`
  }
}

async function keyAt (context, path, scheme) {
  const answer = await (await account(context)).accountGetKey('', { scheme, path })
  return answer.ok ? hex(answer.publicKey) : `error:${answer.reason}`
}

async function signAs (context, payloadType, path) {
  const answer = await (await account(context)).accountOperate('', { scheme: 'secp256k1-ecdsa', path, payloadType, payload: DIGEST, context: {} })
  return answer.ok ? hex(answer.signature) : `error:${answer.reason}`
}

window.orivonIntegration.provide('TOKEN_0_1@tokensite.eth', {
  ownKey: (context) => outcome(() => keyAt(context, OWN_PATH, 'secp256k1-ecdsa')),
  keyAt: (context, path) => outcome(() => keyAt(context, path, 'secp256k1-ecdsa')),
  schnorrKeyAt: (context, path) => outcome(() => keyAt(context, path, 'secp256k1-schnorr')),
  sign: (context) => outcome(() => signAs(context, 'digest-ecdsa', OWN_PATH)),
  signAs: (context, payloadType, path) => outcome(() => signAs(context, payloadType, path))
})
