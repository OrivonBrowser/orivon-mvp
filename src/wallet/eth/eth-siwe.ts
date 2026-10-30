// Reads a Sign-In with Ethereum message (EIP-4361). A text that follows the message grammar line for line is a
// sign-in; any other text is an ordinary message, never a half-read sign-in.
import { chainName } from './eth-known.js'
import { quoted } from './eth-facts.js'
import type { EthReading, FactRow } from './eth-facts.js'

export interface SignIn {
  readonly scheme: string | null
  readonly domain: string
  readonly address: string
  readonly statement: string | null
  readonly uri: string
  readonly chainId: bigint
  readonly expirationTime: string | null
  readonly resources: readonly string[]
}

const HEADER = /^(?:([A-Za-z][A-Za-z0-9+.-]*):\/\/)?([^\s/?#]+) wants you to sign in with your Ethereum account:$/
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const CHAIN_ID = /^[1-9][0-9]{0,19}$/
const NONCE = /^[A-Za-z0-9]{8,64}$/
const TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{5,16}(?:Z|[+-][0-9]{2}:[0-9]{2})$/
const MAX_RESOURCES = 64

/** The sign-in `text` holds, or null when it is not exactly one. */
export function parseSignIn (text: string): SignIn | null {
  const lines = text.split('\n')
  const header = HEADER.exec(lines[0] ?? '')
  const address = lines[1] ?? ''
  if (header === null || !ADDRESS.test(address) || lines[2] !== '') return null
  const hasStatement = lines[3] !== ''
  if (hasStatement && lines[4] !== '') return null
  const statement = hasStatement ? lines[3] ?? '' : null
  const rest = lines.slice(hasStatement ? 5 : 4)
  const take = (name: string): string | null => {
    const line = rest[0]
    if (line === undefined || !line.startsWith(`${name}: `)) return null
    rest.shift()
    return line.slice(name.length + 2)
  }
  const uri = take('URI')
  const version = take('Version')
  const chain = take('Chain ID')
  const nonce = take('Nonce')
  const issued = take('Issued At')
  if (uri === null || uri === '' || version !== '1' || chain === null || !CHAIN_ID.test(chain) || nonce === null || !NONCE.test(nonce) || issued === null || !TIME.test(issued)) return null
  const expiry = take('Expiration Time')
  if (expiry !== null && !TIME.test(expiry)) return null
  const notBefore = take('Not Before')
  if (notBefore !== null && !TIME.test(notBefore)) return null
  take('Request ID')
  const resources: string[] = []
  if (rest[0] === 'Resources:') {
    rest.shift()
    while (rest[0]?.startsWith('- ') === true && resources.length <= MAX_RESOURCES) resources.push((rest.shift() as string).slice(2))
  }
  if (rest.length > 0 || resources.length > MAX_RESOURCES) return null
  return { scheme: header[1] ?? null, domain: header[2] as string, address, statement, uri, chainId: BigInt(chain), expirationTime: expiry, resources }
}

/** The facts of a sign-in. The domain is the one the message names; whether it is the asking site's is for the caller to say. */
export function signInReading (signIn: SignIn): EthReading {
  const where = `${signIn.scheme === null ? '' : `${signIn.scheme}://`}${signIn.domain}`
  const rows: FactRow[] = [{ label: 'Site', value: quoted(where, 80) }, { label: 'Account', value: signIn.address }, { label: 'Network', value: chainName(signIn.chainId) }]
  if (signIn.statement !== null) rows.push({ label: 'Statement', value: quoted(signIn.statement, 140) })
  if (signIn.expirationTime !== null) rows.push({ label: 'Expires', value: signIn.expirationTime })
  const warnings: string[] = []
  if (signIn.resources.length > 0) rows.push({ label: 'Resources', value: `${signIn.resources.length.toString()} named` })
  if (signIn.resources.some((resource) => resource.startsWith('urn:recap:'))) warnings.push('It also gives the site permissions to act for you')
  return {
    kind: 'sign-in', headline: `Sign in to ${quoted(where, 60)}`, rows, warnings, signInDomain: signIn.domain,
    ...(signIn.chainId <= BigInt(Number.MAX_SAFE_INTEGER) ? { chainId: Number(signIn.chainId) } : {})
  }
}
