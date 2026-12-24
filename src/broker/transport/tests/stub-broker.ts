// The full fake `Broker` double every ipc.ts-facing test suite shares --
// split out of ./ipc.test-helpers.ts once that file reached the Rule 2
// ceiling (code-guidelines.md; measured 499/500 before this split, A195's
// own brief: "measure before you add"). One concern per file now: this is
// "how to fake `Broker` itself"; ./ipc.test-helpers.ts keeps the
// PortTransport/socket/server fakes, a different concern that never touches
// this one. Re-exported from there so no existing import site needed to
// change.

import type { Broker, FailableSecureTcpServer, FailableSecureTcpSocket, RawFileStat } from '../../broker-contracts.js'
import type { BrokerUseMethods } from '../../use-contracts.js'
import { LIMITS } from '../../../contracts/index.js'
import type { CapabilityKind } from '../../../contracts/index.js'
import { fail } from '../../errors.js'
import type { ConnectOptions, Grant, LookupAddress, Manifest, SecureConnectOptions, SecureListenOptions } from '../../../contracts/index.js'
import type { FailableDirectoryHandle, FailableFileHandle, FailableTcpServer, FailableTcpSocket, FailableUdpSocket } from '../../handles/handle-contracts.js'

/** A recorded dial without its cancel signal, which every dial carries and no assertion on the other options cares about. */
function withoutSignal<T extends { signal?: AbortSignal }> (opts: T): Omit<T, 'signal'> {
  const { signal: _signal, ...rest } = opts
  return rest
}

/** `Broker.use`: every member records its call, then defers to `overrides` or throws "not stubbed". */
function stubUse (calls: BrokerCall[], overrides: Partial<BrokerUseMethods>): BrokerUseMethods {
  const member = <K extends keyof BrokerUseMethods>(name: K): BrokerUseMethods[K] => ((origin: string, ...args: unknown[]) => {
    calls.push({ method: `use.${name}`, origin, args })
    const implementation = overrides[name] as ((origin: string, ...rest: unknown[]) => unknown) | undefined
    if (implementation === undefined) throw new Error('this stub method was not configured for this test')
    return implementation(origin, ...args)
  }) as BrokerUseMethods[K]
  return {
    plan: member('plan'), grant: member('grant'), revoke: member('revoke'), confirmGivenUnder: member('confirmGivenUnder'), granted: member('granted'), hasGrantsSync: member('hasGrantsSync'),
    declineFor: member('declineFor'), handleFor: member('handleFor'), authorize: member('authorize'),
    handleForPrincipal: member('handleForPrincipal'), authorizePrincipal: member('authorizePrincipal'),
    standardOff: member('standardOff'), requireStandardOn: member('requireStandardOn'),
    grantPrincipal: member('grantPrincipal'), forgetPrincipal: member('forgetPrincipal'), revokePrincipal: member('revokePrincipal'), restorePrincipal: member('restorePrincipal'), grantedPrincipal: member('grantedPrincipal'), endIntegrationVisit: member('endIntegrationVisit'), forgetCodeEverywhere: member('forgetCodeEverywhere'), setDailyBudget: member('setDailyBudget'), holders: member('holders'), integrationPrincipals: member('integrationPrincipals'),
    budgets: {
      open: () => { throw new Error('this stub method was not configured for this test') },
      spent: () => { throw new Error('this stub method was not configured for this test') },
      unrefuse: () => { throw new Error('this stub method was not configured for this test') },
      readings: () => { throw new Error('this stub method was not configured for this test') },
      holdings: () => { throw new Error('this stub method was not configured for this test') },
      change: () => { throw new Error('this stub method was not configured for this test') },
      through: () => { throw new Error('this stub method was not configured for this test') },
      changeThrough: () => { throw new Error('this stub method was not configured for this test') },
      changes: () => { throw new Error('this stub method was not configured for this test') }
    },
    checkResult: ((code: string, fn: string, value: unknown) => {
      calls.push({ method: 'use.checkResult', origin: '', args: [code, fn, value] })
      if (overrides.checkResult === undefined) throw new Error('this stub method was not configured for this test')
      return overrides.checkResult(code, fn, value)
    }) as BrokerUseMethods['checkResult']
  }
}

export interface BrokerCall { readonly method: string, readonly origin: string, readonly args: unknown }

/**
 * A full `Broker`, every method recording its call into `calls` before
 * deferring to `overrides` (or rejecting "not stubbed" if the test never
 * asked for that method to succeed). `grant`/`revoke` are unused by ipc.ts
 * -- see broker/index.ts's own doc on why they have no orivon.*
 * counterpart -- and are never expected to be called by anything ipc.ts
 * itself drives.
 *
 * `registerApp`/`versionFloorFor`/`rollbackAcknowledgedVersionFor`/
 * `acknowledgeRollback` are ALSO unreachable via orivon.* (same reason), but
 * app-install.test.ts's `installFromHint` calls all four directly as the
 * app loader's own seam into the broker -- stubbable here rather than a
 * second full fake Broker (code-guidelines.md Rule 3). `grant`/`revoke`
 * default to throwing (unchanged), but are now ALSO overridable: request-
 * grant.test.ts's `requestGrant` (../../../main/consent/request-grant.ts) is the
 * app loader's own seam's sibling -- one of "the app loader and the
 * permission-prompt UI" this file's own doc on `Broker.grant` names as its
 * only legitimate callers.
 */
export function stubBroker (
  calls: BrokerCall[],
  overrides: Partial<{
    manifest: (origin: string) => Promise<Manifest>
    grants: (origin: string) => Promise<readonly Grant[]>
    /** SYNCHRONOUS, same reasoning as `confineSync` below -- Broker.app.isRegisteredSync has no CONTROL_CHANNEL method (it's an in-process, main-only call from tab construction), but the stub still needs to satisfy Broker's shape. */
    isRegisteredSync: (origin: string) => boolean
    /** SYNCHRONOUS for the same reason, and used for the same kind of decision: which session a tab is built in. */
    hasGrantsSync: (origin: string) => boolean
    /** SYNCHRONOUS, same reasoning as `isRegisteredSync`/`hasGrantsSync` above -- A200's `Broker.app.socketAllowanceSync` has no CONTROL_CHANNEL method (its one caller is electron/serve.ts's loader-side reach path, never ipc.ts), but the stub still needs to satisfy Broker's shape. */
    socketAllowanceSync: (origin: string) => number
    connect: (origin: string, opts: ConnectOptions) => Promise<FailableTcpSocket>
    readdirKinds: Broker['fs']['readdirKinds']
    rmdir: Broker['fs']['rmdir']
    utimes: Broker['fs']['utimes']
    chmod: Broker['fs']['chmod']
    /** A plain `FailableTcpSocket` is given a verified handshake's facts, so a test about the byte relay need not spell them out. */
    connectSecure: (origin: string, opts: SecureConnectOptions) => Promise<FailableTcpSocket | FailableSecureTcpSocket>
    udpBind: (origin: string, opts: { port: number }) => Promise<FailableUdpSocket>
    listen: (origin: string, opts: { port: number }) => Promise<FailableTcpServer>
    /** A plain `FailableTcpServer` is accepted, so a test about the control channel need not build a secure one: nothing here reads its connections. */
    listenSecure: (origin: string, opts: SecureListenOptions) => Promise<FailableTcpServer | FailableSecureTcpServer>
    /** SYNCHRONOUS, like `socketAllowanceSync`: `Broker.app.tlsListenersSync` has no CONTROL_CHANNEL method (diagnostics' own call), but the stub satisfies `Broker`'s shape. */
    tlsListenersSync: Broker['app']['tlsListenersSync']
    integrationListenPortsSync: Broker['app']['integrationListenPortsSync']
    listenPortsSync: Broker['app']['listenPortsSync']
    listenedPortsSync: Broker['app']['listenedPortsSync']
    listenedByOthersSync: Broker['app']['listenedByOthersSync']
    boundByOthersSync: Broker['app']['boundByOthersSync']
    onListenersChanged: Broker['app']['onListenersChanged']
    lookup: (origin: string, opts: { hostname: string }) => Promise<readonly LookupAddress[]>
    resolve: (origin: string, opts: { hostname: string, type: unknown }) => Promise<readonly never[]>
    localAddresses: (origin: string) => Promise<readonly LookupAddress[]>
    readFile: (origin: string, path: string) => Promise<Uint8Array>
    writeFile: (origin: string, path: string, data: Uint8Array) => Promise<void>
    /** SYNCHRONOUS, unlike every other override here (ADR-0016's Broker.fs.confineSync) -- no test in this suite calls it via handleControlRequest, since it has no CONTROL_CHANNEL method of its own (sync-fs.ts's own channel), but the stub still needs to satisfy Broker's shape. */
    confineSync: (origin: string, path: string) => string
    mkdir: (origin: string, path: string, opts?: { recursive?: boolean }) => Promise<void>
    readdir: (origin: string, path: string) => Promise<readonly string[]>
    stat: (origin: string, path: string) => Promise<RawFileStat>
    rm: (origin: string, path: string, opts?: { recursive?: boolean }) => Promise<void>
    rename: (origin: string, from: string, to: string) => Promise<void>
    open: (origin: string, path: string, flags: string) => Promise<FailableFileHandle>
    /**
     * BOTH shapes -- the FILE-returning overload (`opts?.directory` absent
     * or false) AND the FOLDER-returning one (`{ directory: true }`,
     * A195). One override field for both, matching `Broker['fs']
     * .userSelected`'s own overloaded signature (fs-contracts.ts):
     * ../dispatch/fs.ts's directory case is no longer a before-the-broker
     * refusal, so a test exercising it needs this stub able to resolve
     * either return shape.
     */
    userSelected: (origin: string, opts?: { directory?: boolean, multiple?: boolean }) => Promise<FailableDirectoryHandle | null | readonly FailableFileHandle[]>
    idPublicKey: (origin: string, opts: { curve: string }) => Promise<Uint8Array>
    idSign: (origin: string, opts: { curve: string, payload: Uint8Array }) => Promise<Uint8Array>
    webOpenContext: (origin: string, opts: { origin: string, width?: number, height?: number }) => Promise<{ id: string, origin: string }>
    webEvaluate: (origin: string, opts: { id: string, script: string }) => Promise<unknown>
    webClose: (origin: string, opts: { id: string }) => Promise<void>
    webAwaitClose: (origin: string, opts: { id: string }) => Promise<void>
    secretsAvailable: (origin: string) => Promise<boolean>
    secretsEncrypt: (origin: string, plaintext: Uint8Array) => Promise<Uint8Array>
    secretsDecrypt: (origin: string, ciphertext: Uint8Array) => Promise<Uint8Array>
    trustRequireScoreGrant: (origin: string) => void
    fetchRequireFetchGrant: (origin: string) => void
    fetchAcquire: Broker['fetch']['acquire']
    /** SYNCHRONOUS: whether `origin` holds `capability` now, which the control channel reads before it answers a read of the browser (`app.clientId`, `integrations.installed`). */
    heldSync: (origin: string, capability: CapabilityKind) => boolean
    /** `Broker.use`, each member recorded as `use.<member>` and deferring to the override given. */
    use: Partial<BrokerUseMethods>
    bareRun: Broker['bare']['run']
    barePaths: Broker['bare']['paths']
    registerApp: (origin: string, manifest: Manifest) => Promise<void>
    versionFloorFor: (origin: string) => Promise<string>
    rollbackAcknowledgedVersionFor: (origin: string) => Promise<string | undefined>
    acknowledgeRollback: (origin: string, version: string) => Promise<void>
    declinedCapabilitiesFor: Broker['declinedCapabilitiesFor']
    recordDeclinedConsent: Broker['recordDeclinedConsent']
    clearDeclinedConsent: Broker['clearDeclinedConsent']
    grant: Broker['grant']
    revoke: Broker['revoke']
    dropOrigin: Broker['dropOrigin']
    revokeIntegrations: Broker['revokeIntegrations']
  }> = {}
): Broker {
  const notStubbed = async (): Promise<never> => { throw new Error('this stub method was not configured for this test') }
  const notStubbedSync = (): never => { throw new Error('this stub method was not configured for this test') }
  return {
    embed: { originsSync: () => undefined, holdsListenerSync: () => false, onListenerClosed: () => () => {}, scriptSync: () => undefined, attach: notStubbedSync, setScript: notStubbed, forgetScript: () => {} },
    app: {
      manifest: async (origin) => {
        calls.push({ method: 'app.manifest', origin, args: undefined })
        return await (overrides.manifest?.(origin) ?? notStubbed())
      },
      grants: async (origin) => {
        calls.push({ method: 'app.grants', origin, args: undefined })
        return await (overrides.grants?.(origin) ?? notStubbed())
      },
      isRegisteredSync: (origin) => {
        calls.push({ method: 'app.isRegisteredSync', origin, args: undefined })
        return overrides.isRegisteredSync?.(origin) ?? false
      },
      hasGrantsSync: (origin) => {
        calls.push({ method: 'app.hasGrantsSync', origin, args: undefined })
        return overrides.hasGrantsSync?.(origin) ?? false
      },
      heldSync: (origin, capability) => {
        calls.push({ method: 'app.heldSync', origin, args: capability })
        return overrides.heldSync?.(origin, capability) ?? false
      },
      declaresSync: () => false,
      grantedPatternsSync: () => undefined,
      tlsListenersSync: (origin) => overrides.tlsListenersSync?.(origin) ?? [],
      integrationListenPortsSync: () => overrides.integrationListenPortsSync?.() ?? new Set(),
      listenPortsSync: (principal) => overrides.listenPortsSync?.(principal) ?? new Set(),
      listenedPortsSync: () => overrides.listenedPortsSync?.() ?? new Set(),
      listenedByOthersSync: (principal) => overrides.listenedByOthersSync?.(principal) ?? new Set(),
      boundByOthersSync: (principal) => overrides.boundByOthersSync?.(principal) ?? new Set(),
      onListenersChanged: (listener) => overrides.onListenersChanged?.(listener) ?? (() => {}),
      socketAllowanceSync: (origin) => {
        calls.push({ method: 'app.socketAllowanceSync', origin, args: undefined })
        return overrides.socketAllowanceSync?.(origin) ?? LIMITS.defaultConcurrentSockets
      },
      socketUsageSync: (origin) => ({ open: 0, inFlight: 0, allowance: overrides.socketAllowanceSync?.(origin) ?? LIMITS.defaultConcurrentSockets }),
      reachBypassesProxy: async () => false,
      registeredOriginsSync: () => [],
      grantedSitesSync: () => [],
      persistedAppsSync: () => [],
      // Present so this stub still satisfies `Broker`; no test here drives
      // it -- A158's early-hydration seam is a loader-side caller
      // (electron/serve.ts's registerServingFor), never reached via ipc.ts.
      hydrateFromPinnedManifest: async () => {},
      // Satisfies `Broker`; unused here -- `app.pickedPaths` is a
      // settings-surface call (PermissionsController), never CONTROL_CHANNEL.
      pickedPaths: async () => []
    },
    // Satisfies `Broker`; a host instance's net is the subsystem's to ask for, never the control channel's.
    netOn: () => { throw new Error('netOn is not stubbed') },
    net: {
      connect: async (origin, opts) => {
        calls.push({ method: 'net.connect', origin, args: withoutSignal(opts) })
        return await (overrides.connect?.(origin, opts) ?? notStubbed())
      },
      connectSecure: async (origin, opts) => {
        calls.push({ method: 'net.connectSecure', origin, args: withoutSignal(opts) })
        const socket = await (overrides.connectSecure?.(origin, opts) ?? notStubbed())
        return 'authorized' in socket ? socket : Object.assign(socket, { authorized: true, alpnProtocol: false as const, peerCertificate: null })
      },
      // Present so this stub still satisfies `Broker`; no test here drives it.
      // The udp control method is a separate change (see the PR stack).
      udpBind: async (origin, opts) => {
        calls.push({ method: 'net.udpBind', origin, args: opts })
        return await (overrides.udpBind?.(origin, opts) ?? notStubbed())
      },
      // Same story as `udpBind` above: satisfies `Broker`, unused by any IPC
      // test here -- net.listen has no control-channel wiring yet (see this
      // lane's own PR body for why that is out of scope).
      listen: async (origin, opts) => {
        calls.push({ method: 'net.listen', origin, args: opts })
        return await (overrides.listen?.(origin, opts) ?? notStubbed())
      },
      listenSecure: async (origin, opts) => {
        calls.push({ method: 'net.listenSecure', origin, args: opts })
        return (await (overrides.listenSecure?.(origin, opts) ?? notStubbed())) as FailableSecureTcpServer
      },
      // Satisfies `Broker`; exercised by whichever suite drives net.lookup
      // through `overrides.lookup` -- unused elsewhere the same way udpBind
      // and listen were before their own control methods landed.
      resolve: async (origin, opts) => {
        calls.push({ method: 'net.resolve', origin, args: opts })
        return await (overrides.resolve?.(origin, opts) ?? notStubbed())
      },
      lookup: async (origin, opts) => {
        calls.push({ method: 'net.lookup', origin, args: opts })
        return await (overrides.lookup?.(origin, opts) ?? notStubbed())
      },
      localAddresses: async (origin) => {
        calls.push({ method: 'net.localAddresses', origin, args: undefined })
        return await (overrides.localAddresses?.(origin) ?? notStubbed())
      }
    },
    fs: {
      readFile: async (origin, path) => {
        calls.push({ method: 'fs.readFile', origin, args: path })
        return await (overrides.readFile?.(origin, path) ?? notStubbed())
      },
      writeFile: async (origin, path, data) => {
        calls.push({ method: 'fs.writeFile', origin, args: { path, data } })
        await (overrides.writeFile?.(origin, path, data) ?? notStubbed())
      },
      confineSync: (origin, path) => {
        calls.push({ method: 'fs.confineSync', origin, args: path })
        if (overrides.confineSync !== undefined) return overrides.confineSync(origin, path)
        throw new Error('this stub method was not configured for this test')
      },
      sync: {
        writeFile: () => { throw new Error('this stub method was not configured for this test') },
        mkdir: () => { throw new Error('this stub method was not configured for this test') },
        readdir: () => { throw new Error('this stub method was not configured for this test') },
        stat: () => { throw new Error('this stub method was not configured for this test') },
        readdirKinds: () => { throw new Error('this stub method was not configured for this test') },
        rmdir: () => { throw new Error('this stub method was not configured for this test') },
        utimes: () => { throw new Error('this stub method was not configured for this test') },
        chmod: () => { throw new Error('this stub method was not configured for this test') },
        rm: () => { throw new Error('this stub method was not configured for this test') },
        rename: () => { throw new Error('this stub method was not configured for this test') }
      },
      mkdir: async (origin, path, opts) => {
        calls.push({ method: 'fs.mkdir', origin, args: { path, opts } })
        await (overrides.mkdir?.(origin, path, opts) ?? notStubbed())
      },
      readdir: async (origin, path) => {
        calls.push({ method: 'fs.readdir', origin, args: path })
        return await (overrides.readdir?.(origin, path) ?? notStubbed())
      },
      readdirKinds: async (origin, path) => {
        calls.push({ method: 'fs.readdirKinds', origin, args: path })
        return await (overrides.readdirKinds?.(origin, path) ?? notStubbed())
      },
      rmdir: async (origin, path) => {
        calls.push({ method: 'fs.rmdir', origin, args: path })
        await (overrides.rmdir?.(origin, path) ?? notStubbed())
      },
      chmod: async (origin, path, mode) => {
        calls.push({ method: 'fs.chmod', origin, args: { path, mode } })
        await (overrides.chmod?.(origin, path, mode) ?? notStubbed())
      },
      utimes: async (origin, path, times) => {
        calls.push({ method: 'fs.utimes', origin, args: { path, times } })
        await (overrides.utimes?.(origin, path, times) ?? notStubbed())
      },
      stat: async (origin, path) => {
        calls.push({ method: 'fs.stat', origin, args: path })
        return await (overrides.stat?.(origin, path) ?? notStubbed())
      },
      rm: async (origin, path, opts) => {
        calls.push({ method: 'fs.rm', origin, args: { path, opts } })
        await (overrides.rm?.(origin, path, opts) ?? notStubbed())
      },
      rename: async (origin, from, to) => {
        calls.push({ method: 'fs.rename', origin, args: { from, to } })
        await (overrides.rename?.(origin, from, to) ?? notStubbed())
      },
      open: async (origin, path, flags) => {
        calls.push({ method: 'fs.open', origin, args: { path, flags } })
        return await (overrides.open?.(origin, path, flags) ?? notStubbed())
      },
      handleGone: (origin, handleId) => {
        calls.push({ method: 'fs.handleGone', origin, args: handleId })
        return fail('denied', 'no such file handle for this origin', handleId)
      },
      // Cast the same way the other narrower-than-`Broker` overrides here
      // already do (see `overrides.userSelected`'s own doc above for why).
      userSelected: (async (origin: string, opts?: { directory?: boolean, multiple?: boolean }) => {
        calls.push({ method: 'fs.userSelected', origin, args: opts })
        return await (overrides.userSelected?.(origin, opts) ?? notStubbed())
      }) as Broker['fs']['userSelected']
    },
    id: {
      publicKey: async (origin, opts) => {
        calls.push({ method: 'id.publicKey', origin, args: opts })
        return await (overrides.idPublicKey?.(origin, opts) ?? notStubbed())
      },
      sign: async (origin, opts) => {
        calls.push({ method: 'id.sign', origin, args: opts })
        return await (overrides.idSign?.(origin, opts) ?? notStubbed())
      }
    },
    web: {
      openContext: async (origin, opts) => {
        calls.push({ method: 'web.openContext', origin, args: opts })
        return await (overrides.webOpenContext?.(origin, opts) ?? notStubbed())
      },
      evaluate: async (origin, opts) => {
        calls.push({ method: 'web.evaluate', origin, args: opts })
        return await (overrides.webEvaluate?.(origin, opts) ?? notStubbed())
      },
      close: async (origin, opts) => {
        calls.push({ method: 'web.close', origin, args: opts })
        await (overrides.webClose?.(origin, opts) ?? notStubbed())
      },
      awaitClose: async (origin, opts) => {
        calls.push({ method: 'web.awaitClose', origin, args: opts })
        await (overrides.webAwaitClose?.(origin, opts) ?? notStubbed())
      }
    },
    secrets: {
      available: async (origin) => {
        calls.push({ method: 'secrets.available', origin, args: undefined })
        return await (overrides.secretsAvailable?.(origin) ?? notStubbed())
      },
      encrypt: async (origin, plaintext) => {
        calls.push({ method: 'secrets.encrypt', origin, args: plaintext })
        return await (overrides.secretsEncrypt?.(origin, plaintext) ?? notStubbed())
      },
      decrypt: async (origin, ciphertext) => {
        calls.push({ method: 'secrets.decrypt', origin, args: ciphertext })
        return await (overrides.secretsDecrypt?.(origin, ciphertext) ?? notStubbed())
      }
    },
    trust: {
      requireScoreGrant: (origin) => {
        calls.push({ method: 'trust.requireScoreGrant', origin, args: undefined })
        if (overrides.trustRequireScoreGrant === undefined) notStubbedSync()
        else overrides.trustRequireScoreGrant(origin)
      }
    },
    fetch: {
      requireFetchGrant: (origin) => {
        calls.push({ method: 'fetch.requireFetchGrant', origin, args: undefined })
        if (overrides.fetchRequireFetchGrant === undefined) notStubbedSync()
        else overrides.fetchRequireFetchGrant(origin)
      },
      acquire: (origin) => {
        calls.push({ method: 'fetch.acquire', origin, args: undefined })
        return overrides.fetchAcquire === undefined ? notStubbedSync() : overrides.fetchAcquire(origin)
      }
    },
    use: stubUse(calls, overrides.use ?? {}),
    bare: {
      run: async (origin, entry, args, caller) => {
        calls.push({ method: 'bare.run', origin, args: { entry, args, caller } })
        return await (overrides.bareRun?.(origin, entry, args, caller) ?? notStubbed())
      },
      paths: async (origin, caller) => {
        calls.push({ method: 'bare.paths', origin, args: caller })
        return await (overrides.barePaths?.(origin, caller) ?? notStubbed())
      },
      counts: () => ({ held: 0, exitedAwaitingPage: 0 })
    },
    registerApp: async (origin, manifest) => {
      calls.push({ method: 'registerApp', origin, args: manifest })
      await (overrides.registerApp?.(origin, manifest) ?? notStubbed())
    },
    versionFloorFor: async (origin) => {
      calls.push({ method: 'versionFloorFor', origin, args: undefined })
      return await (overrides.versionFloorFor?.(origin) ?? notStubbed())
    },
    rollbackAcknowledgedVersionFor: async (origin) => {
      calls.push({ method: 'rollbackAcknowledgedVersionFor', origin, args: undefined })
      return await (overrides.rollbackAcknowledgedVersionFor?.(origin) ?? notStubbed())
    },
    acknowledgeRollback: async (origin, version) => {
      calls.push({ method: 'acknowledgeRollback', origin, args: version })
      await (overrides.acknowledgeRollback?.(origin, version) ?? notStubbed())
    },
    declinedCapabilitiesFor: async (origin) => {
      calls.push({ method: 'declinedCapabilitiesFor', origin, args: undefined })
      return await (overrides.declinedCapabilitiesFor?.(origin) ?? notStubbed())
    },
    recordDeclinedConsent: async (origin, capabilities) => {
      calls.push({ method: 'recordDeclinedConsent', origin, args: capabilities })
      await (overrides.recordDeclinedConsent?.(origin, capabilities) ?? notStubbed())
    },
    clearDeclinedConsent: async (origin) => {
      calls.push({ method: 'clearDeclinedConsent', origin, args: undefined })
      await (overrides.clearDeclinedConsent?.(origin) ?? notStubbed())
    },
    grant: async (origin, capability, patterns) => {
      calls.push({ method: 'grant', origin, args: { capability, patterns } })
      if (overrides.grant !== undefined) return await overrides.grant(origin, capability, patterns)
      throw new Error('grant is not reachable via orivon.* and this stub was not configured for a test that calls it directly')
    },
    revoke: async (origin, grantId) => {
      calls.push({ method: 'revoke', origin, args: grantId })
      if (overrides.revoke !== undefined) { await overrides.revoke(origin, grantId); return }
      throw new Error('revoke is not reachable via orivon.* and this stub was not configured for a test that calls it directly')
    },
    revokePersisted: async () => {
      throw new Error('revokePersisted is not reachable via orivon.* and this stub was not configured for a test that calls it directly')
    },
    revokeUserSelectedPath: async () => {
      throw new Error('revokeUserSelectedPath is not reachable via orivon.* and this stub was not configured for a test that calls it directly')
    },
    // Satisfies `Broker`; no ipc.ts-facing test here drives a live-update
    // listener, so subscribing is a no-op that never fires.
    onGrantsChanged: () => () => {},
    forgetOrigin: notStubbed,
    dropOrigin: async (origin) => {
      calls.push({ method: 'dropOrigin', origin, args: undefined })
      await (overrides.dropOrigin?.(origin) ?? Promise.resolve())
    },
    dropRerouted: notStubbed,
    revokeIntegrations: async (match) => {
      calls.push({ method: 'revokeIntegrations', origin: '', args: match })
      await (overrides.revokeIntegrations?.(match) ?? Promise.resolve())
    },
    endVisit: async () => {},
    forgetCodeGrants: async () => {},
    forgetAllSiteCodeGrants: async () => {},
    integrationPrincipalsWithKinds: async () => []
  }
}
