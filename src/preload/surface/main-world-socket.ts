// The last of the installers handed to `contextBridge.executeInMainWorld` (./main-world-install.ts has the order), the
// one that builds `window.orivon`. SERIALISED (Function.prototype.toString) and re-evaluated fresh in the main world, so
// every helper it needs is declared inside its own body or taken from the slot the earlier installers filled: no free
// variables, no imports, no module-level consts (README.md's Design notes). `bridge` is a plain object of proxied
// closures surface/orivon.ts built, one per CONTROL_CHANNEL method; `target` defaults to the real `window`
// (overridable, matching @orivon/shim/globals.ts) so a test never mutates the shared global.

import type { BindScope, CapabilityRequest, InstallRequest, IpFamily, SecureConnectOptions, SecureListenOptions } from '../../contracts/index.js'
import type { MainWorldBridge, OrivonLimits, SurfaceBuilders } from './main-world-bridges.js'

export function installOrivon (
  bridge: MainWorldBridge,
  /** Read by the socket builders, which the earlier installers were handed it for. */
  _limits: OrivonLimits,
  target: { orivon?: unknown } = typeof window === 'undefined' ? {} : window as unknown as { orivon?: unknown },
  /** As the attribution installer's: false only in the child host's preload. */
  attributeCallers = true
): void {
  // Taken and removed before anything else: the slot is for the installers alone.
  const slot = target as Record<symbol, SurfaceBuilders | undefined>
  const {
    toOrivonError, callRevived, buildSocket, buildServer, buildUdpSocket, buildFile, buildDirectory, buildWebContext,
    captureCaller, callerIsRefused, guarded, makeUse, makeRequestIdentity, payRequestCopy, buildPayment, buildBareWorker, makeFetch
  } = slot[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  delete slot[Symbol.for('orivon.surface-builders')]

  // UNWRAPPED net.connect/net.connectSecure for ../routed/dial.ts (internal-net slot below). ADR-0071: an AbortSignal cannot cross the bridge, so the isolated side gets a function registering its cancel instead.
  async function dial<T = Awaited<ReturnType<typeof bridge.netConnect>>> (open: (rest: never, onAbandon?: (listener: () => void) => void) => Promise<T>, opts: unknown, build: (answer: T) => unknown = buildSocket as (answer: T) => unknown): Promise<unknown> {
    const { signal, ...rest } = (typeof opts === 'object' && opts !== null ? opts : {}) as { signal?: unknown }
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw toOrivonError('invalid', { message: 'orivon: signal must be an AbortSignal' })
    if (signal?.aborted === true) throw toOrivonError('closed', { message: 'orivon: the call was aborted before it began' })
    let hook = (): void => {}
    const onAbandon = signal === undefined ? undefined : (listener: () => void): void => { hook = () => { listener() }; signal.addEventListener('abort', hook, { once: true }) }
    try { return build(await callRevived(open(rest as never, onAbandon))) } finally { signal?.removeEventListener('abort', hook) }
  }
  const netConnectImpl = async (opts: { host: string, port: number, signal?: AbortSignal }): Promise<unknown> => await dial(bridge.netConnect, opts)
  const netConnectSecureImpl = async (opts: SecureConnectOptions): Promise<unknown> => await dial(bridge.netConnectSecure, opts)

  /** One blocking round trip over `bridge.fsSync`. It never throws, so the failure is built and thrown HERE, never via callRevived. */
  function syncCall (op: string, args: unknown[]): unknown {
    const r = bridge.fsSync(op, args)
    if (r.ok) return r.result
    throw toOrivonError(r.code, r.platformCode === undefined ? { message: r.message } : { message: r.message, platformCode: r.platformCode })
  }
  // The page's synchronous twin of `fs` (`Symbol.for('orivon.synchronous')`, like a Worker's): the path-based members only, no `open`, attributed like readFileSync.
  const synchronousFs = Object.fromEntries(['stat', 'readFile', 'writeFile', 'mkdir', 'readdir', 'rmdir', 'utimes', 'chmod', 'rm', 'rename'].map((op) => [op, guarded((...args: unknown[]) => syncCall(op, args), true)]))

  const pageFetch = makeFetch?.(bridge.fetchOpen) ?? (async () => { throw toOrivonError('unavailable', { message: 'orivon: fetch is unavailable here' }) })

  const app = Object.freeze({
    manifest: guarded(async () => await callRevived(bridge.appManifest())),
    grants: guarded(async () => await callRevived(bridge.appGrants())),
    requestGrant: guarded(async (request: CapabilityRequest) => await callRevived(bridge.appRequestGrant(request))),
    onOpenUrl: guarded((listener: (url: string) => void) => bridge.appOnOpenUrl(listener)), requestSchemeHandler: guarded(async (scheme: string) => await callRevived(bridge.appRequestSchemeHandler(scheme))), isSchemeHandler: guarded(async (scheme: string) => await callRevived(bridge.appIsSchemeHandler(scheme))),
    clientId: guarded(async () => await callRevived(bridge.appClientId())),
    setProgress: guarded(async (value: number | 'busy' | null) => await callRevived(bridge.appSetProgress(value))),
    openDevTools: guarded(async () => await callRevived(bridge.appOpenDevTools())),
    undeclaredResources: Object.freeze({ ...bridge.undeclaredResources })
  })
  const api = {
    version: 0, app, site: app,
    fs: Object.freeze({
      readFile: guarded(async (path: string) => await callRevived(bridge.fsReadFile(path))),
      writeFile: guarded(async (path: string, data: Uint8Array) => { await callRevived(bridge.fsWriteFile(path, data)) }),
      // NOT `async`, genuinely synchronous through `executeInMainWorld` -- see `syncCall`.
      readFileSync: guarded((path: string) => syncCall('readFile', [path]) as Uint8Array, true),
      mkdir: guarded(async (path: string, opts?: { recursive?: boolean }) => { await callRevived(bridge.fsMkdir(path, opts)) }),
      readdir: guarded(async (path: string, opts?: { kinds?: boolean }) => await callRevived(bridge.fsReaddir(path, opts?.kinds === true))),
      rmdir: guarded(async (path: string) => { await callRevived(bridge.fsRmdir(path)) }),
      utimes: guarded(async (path: string, times: { atimeMs?: number, mtimeMs?: number }) => { await callRevived(bridge.fsUtimes(path, times?.atimeMs, times?.mtimeMs)) }), chmod: guarded(async (path: string, mode: number) => { await callRevived(bridge.fsChmod(path, mode)) }),
      stat: guarded(async (path: string) => await callRevived(bridge.fsStat(path))),
      rm: guarded(async (path: string, opts?: { recursive?: boolean }) => { await callRevived(bridge.fsRm(path, opts)) }),
      rename: guarded(async (from: string, to: string) => { await callRevived(bridge.fsRename(from, to)) }),
      open: guarded(async (path: string, flags: string) => buildFile(await callRevived(bridge.fsOpen(path, flags)))),
      // Routes on `opts?.directory`, matching capability-api.ts's own overload split (A195).
      userSelected: guarded(async (opts?: { directory?: boolean, multiple?: boolean }) => {
        if (opts?.directory === true) {
          const dir = await callRevived(bridge.fsUserSelectedDirectory())
          return dir === null ? null : buildDirectory(dir)
        }
        const fileOpts = opts?.multiple === undefined ? undefined : { multiple: opts.multiple }
        return (await callRevived(bridge.fsUserSelected(fileOpts))).map(buildFile)
      })
    }),
    id: Object.freeze({
      publicKey: guarded(async (opts: { curve: string }) => await callRevived(bridge.idPublicKey(opts.curve))),
      sign: guarded(async (opts: { curve: string, payload: Uint8Array }) => await callRevived(bridge.idSign(opts.curve, opts.payload))),
      requestIdentity: guarded(makeRequestIdentity(bridge))
    }),
    secrets: Object.freeze({
      available: guarded(async () => await callRevived(bridge.secretsAvailable())),
      encrypt: guarded(async (plaintext: Uint8Array) => await callRevived(bridge.secretsEncrypt(plaintext))),
      decrypt: guarded(async (ciphertext: Uint8Array) => await callRevived(bridge.secretsDecrypt(ciphertext)))
    }),
    trust: Object.freeze({
      websiteScore: guarded(async (address: string) => await callRevived(bridge.trustWebsiteScore(address))),
      mark: guarded(async (of: string) => await callRevived(bridge.trustMark(of)))
    }),
    integrations: Object.freeze({ installed: guarded(async () => await callRevived(bridge.integrationsInstalled())), install: guarded(async (request: InstallRequest) => await callRevived(bridge.integrationsInstall(request))) }),
    use: guarded(makeUse(bridge)),
    fetch: guarded(pageFetch),
    pay: guarded(async (request: unknown) => buildPayment(await callRevived(bridge.payRequest(payRequestCopy(request))))),
    web: Object.freeze({
      openContext: guarded(async (origin: string, options?: { width?: number, height?: number }) => buildWebContext(await callRevived(bridge.webOpenContext({ origin, ...options })))),
      setEmbedScript: guarded(async (source: string) => { await callRevived(bridge.webSetEmbedScript(source)) })
    }),
    net: Object.freeze({
      connect: guarded(netConnectImpl), connectSecure: guarded(netConnectSecureImpl),
      udpBind: guarded(async (opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string, reuseAddress?: true }) => buildUdpSocket(await callRevived(bridge.netUdpBind(opts)))),
      listen: guarded(async (opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string }) => buildServer(await callRevived(bridge.netListen(opts)))),
      listenSecure: guarded(async (opts: SecureListenOptions) => buildServer(await callRevived(bridge.netListenSecure(opts)))),
      lookup: guarded(async (opts: { hostname: string }) => await callRevived(bridge.netLookup(opts))),
      resolve: guarded(async (opts: unknown) => await dial(bridge.netResolve, opts, (records) => records)),
      localAddresses: guarded(async () => await callRevived(bridge.netLocalAddresses()))
    }),
    bare: Object.freeze({
      versions: bridge.bareVersions === null ? null : Object.freeze({ bare: bridge.bareVersions.bare }),
      run: guarded(async (entry: string, args?: readonly string[]) => buildBareWorker(await callRevived(bridge.bareRun(entry, args)))),
      paths: guarded(async () => await callRevived(bridge.barePaths()))
    })
  }
  // Not on the child host's object: it never meets a page, so there is no call to attribute.
  if (attributeCallers) Object.defineProperty(api, Symbol.for('orivon.synchronous'), { value: Object.freeze({ fs: Object.freeze(synchronousFs) }) })
  // Not assignable: a page script could otherwise replace orivon.net.connect for every other script on the page.
  Object.defineProperty(target, 'orivon', { value: Object.freeze(api), writable: false, configurable: false, enumerable: true })

  // A private slot for the ../routed/ installers alone -- README.md's Design notes. `callerIsPage` is `guarded`'s own attribution, shared rather than copied a third time.
  try {
    Reflect.defineProperty(target, Symbol.for('orivon.internal-net'), {
      value: Object.freeze({
        connect: netConnectImpl, connectSecure: netConnectSecureImpl,
        callerIsPage: (exclude: (...args: never[]) => unknown) => { const c = captureCaller(exclude); return !c.tampered && !callerIsRefused(c.frames) }
      }),
      writable: false, configurable: true, enumerable: false
    })
  } catch { /* no internal net path for ../routed/ this session; it fails closed on its own missing-slot check */ }
}
