// Bundled against the shim by ./e2e-node-net-dns-http-tls.test.ts into the fixture app's page script: the parts of `tls` that
// are values and need no connection. A `SecureContext` and the checks `createSecureContext` makes of its options, the root
// certificates Node bundles and the four types `getCACertificates` is asked for, the cipher list, the default protocol versions,
// `convertALPNProtocols` and the checks `setDefaultCACertificates` makes of what it is given. Node 24 gives the same answers
// to every case.
import * as tls from 'tls'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a call that should have thrown threw, in the fields an app branches on; `threw: false` when it returned. */
export type Raised = { threw: false } | { threw: true, name: string, code: string | undefined, message: string }

export interface TlsContextResults {
  /** What `createSecureContext` returns, with no option and with the options that set a version range and a cipher list. */
  readonly contexts?: Outcome<{ constructorName: string, isSecureContext: boolean, hasContext: boolean, withOptionsIsSecureContext: boolean }>
  /** The refusals of `createSecureContext`, by the option that was wrong. */
  readonly contextErrors?: Outcome<Record<string, Raised>>
  /** `rootCertificates`: what it is, and enough of its text to tell Node's list from another of the same length. */
  readonly rootCertificates?: Outcome<{
    isArray: boolean
    frozen: boolean
    length: number
    allPemStrings: boolean
    textLength: number
    first: string
    last: string
  }>
  /** `getCACertificates` of each type, and its refusals. */
  readonly caCertificates?: Outcome<{
    bundled: { length: number, frozen: boolean, sameAsRootCertificates: boolean }
    defaultLength: number
    extraLength: number
    systemLength: number
    errors: Record<string, Raised>
  }>
  /** `getCiphers()`: how many, the ends of the list, that it is in lower case and in order, and that each call gives a new array. */
  readonly ciphers?: Outcome<{ length: number, first: string[], last: string[], lowerCase: boolean, sorted: boolean, fresh: boolean, hasTls13Gcm: boolean }>
  /** The values the module exports for a context to start from. */
  readonly defaults?: Outcome<{ minVersion: string, maxVersion: string, ecdhCurve: string, renegotiationLimit: number, renegotiationWindow: number }>
  /** `convertALPNProtocols`: the bytes it sets from an array of names and from a view, what it leaves alone, and what it refuses. */
  readonly alpn?: Outcome<{
    fromNames: { bytes: number[], className: string }
    fromView: { bytes: number[], className: string }
    returned: string
    leftAlone: string[]
    errors: Record<string, Raised>
  }>
  /** What `setDefaultCACertificates` refuses, and that the default list is as it was after. */
  readonly setDefault?: Outcome<{ errors: Record<string, Raised>, defaultLengthAfter: number }>
  readonly error?: string
}

function raises (step: () => unknown): Raised {
  try {
    step()
    return { threw: false }
  } catch (error) {
    const { name, code, message } = error as { name: string, code?: string, message: string }
    return { threw: true, name, code, message }
  }
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

/** The members of `tls` that Node's own typings leave out, and `createSecureContext` taking whatever a case hands it. */
const loose = tls as unknown as {
  SecureContext: abstract new () => object
  convertALPNProtocols: (protocols: unknown, out: { ALPNProtocols?: unknown }) => unknown
}
const looseCreate = tls.createSecureContext as unknown as (options?: unknown) => unknown

function contexts (): NonNullable<TlsContextResults['contexts']> {
  const plain = tls.createSecureContext()
  const withOptions = tls.createSecureContext({ minVersion: 'TLSv1.2', maxVersion: 'TLSv1.3', ciphers: 'ECDHE-RSA-AES128-GCM-SHA256' })
  return {
    constructorName: plain.constructor.name,
    isSecureContext: plain instanceof loose.SecureContext,
    hasContext: typeof (plain as unknown as { context: unknown }).context === 'object',
    withOptionsIsSecureContext: withOptions instanceof loose.SecureContext
  }
}

function contextErrors (): NonNullable<TlsContextResults['contextErrors']> {
  return {
    minVersionUnknown: raises(() => looseCreate({ minVersion: 'TLSv1.9' })),
    minVersionNotAString: raises(() => looseCreate({ minVersion: 5 })),
    maxVersionUnknown: raises(() => looseCreate({ maxVersion: 'x' })),
    ciphersNotAString: raises(() => looseCreate({ ciphers: 5 })),
    caNotText: raises(() => looseCreate({ ca: 5 })),
    keyNotText: raises(() => looseCreate({ key: 5 })),
    certNotText: raises(() => looseCreate({ cert: 5 })),
    optionsNotAnObject: raises(() => looseCreate(5))
  }
}

function rootCertificates (): NonNullable<TlsContextResults['rootCertificates']> {
  const roots = tls.rootCertificates
  return {
    isArray: Array.isArray(roots),
    frozen: Object.isFrozen(roots),
    length: roots.length,
    allPemStrings: roots.every((pem) => typeof pem === 'string' && pem.startsWith('-----BEGIN CERTIFICATE-----')),
    textLength: roots.join('').length,
    first: (roots[0] as string).slice(0, 80),
    last: (roots[roots.length - 1] as string).slice(0, 80)
  }
}

function caCertificates (): NonNullable<TlsContextResults['caCertificates']> {
  const bundled = tls.getCACertificates('bundled')
  const caOf = tls.getCACertificates as unknown as (type?: unknown) => unknown
  return {
    bundled: { length: bundled.length, frozen: Object.isFrozen(bundled), sameAsRootCertificates: bundled.every((pem, index) => pem === tls.rootCertificates[index]) },
    defaultLength: tls.getCACertificates('default').length,
    extraLength: tls.getCACertificates('extra').length,
    systemLength: tls.getCACertificates('system').length,
    errors: {
      unknownType: raises(() => caOf('nope')),
      typeNotAString: raises(() => caOf(5))
    }
  }
}

function ciphers (): NonNullable<TlsContextResults['ciphers']> {
  const list = tls.getCiphers()
  return {
    length: list.length,
    first: list.slice(0, 3),
    last: list.slice(-3),
    lowerCase: list.every((name) => name === name.toLowerCase()),
    sorted: list.every((name, index) => index === 0 || (list[index - 1] as string) < name),
    fresh: tls.getCiphers() !== list,
    hasTls13Gcm: list.includes('tls_aes_256_gcm_sha384')
  }
}

function defaults (): NonNullable<TlsContextResults['defaults']> {
  return {
    minVersion: tls.DEFAULT_MIN_VERSION,
    maxVersion: tls.DEFAULT_MAX_VERSION,
    ecdhCurve: tls.DEFAULT_ECDH_CURVE,
    renegotiationLimit: tls.CLIENT_RENEG_LIMIT,
    renegotiationWindow: tls.CLIENT_RENEG_WINDOW
  }
}

function alpn (): NonNullable<TlsContextResults['alpn']> {
  const convert = loose.convertALPNProtocols
  const bytesOf = (out: { ALPNProtocols?: unknown }): { bytes: number[], className: string } => {
    const held = out.ALPNProtocols as Uint8Array
    return { bytes: [...held], className: held.constructor.name }
  }
  const fromNames: { ALPNProtocols?: unknown } = {}
  convert(['h2', 'http/1.1'], fromNames)
  const fromView: { ALPNProtocols?: unknown } = {}
  convert(new Uint8Array([2, 104, 50]), fromView)
  const text: { ALPNProtocols?: unknown } = {}
  convert('h2', text)
  const none: { ALPNProtocols?: unknown } = {}
  convert(undefined, none)
  return {
    fromNames: bytesOf(fromNames),
    fromView: bytesOf(fromView),
    returned: String(convert(['h2'], {})),
    leftAlone: [...Object.keys(text), ...Object.keys(none)],
    errors: {
      entryNotText: raises(() => convert([5], {})),
      nameTooLong: raises(() => convert(['x'.repeat(256)], {}))
    }
  }
}

function setDefault (): NonNullable<TlsContextResults['setDefault']> {
  const set = tls.setDefaultCACertificates as unknown as (certificates: unknown) => void
  const errors = {
    notAnArray: raises(() => { set('x') }),
    entryNotText: raises(() => { set([5]) }),
    noCertificateInText: raises(() => { set(['not a certificate']) })
  }
  return { errors, defaultLengthAfter: tls.getCACertificates('default').length }
}

async function run (): Promise<TlsContextResults> {
  return {
    contexts: await attempt(contexts),
    contextErrors: await attempt(contextErrors),
    rootCertificates: await attempt(rootCertificates),
    caCertificates: await attempt(caCertificates),
    ciphers: await attempt(ciphers),
    defaults: await attempt(defaults),
    alpn: await attempt(alpn),
    setDefault: await attempt(setDefault)
  }
}

;(globalThis as unknown as { tlsContextE2e: { run: () => Promise<TlsContextResults> } }).tlsContextE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
