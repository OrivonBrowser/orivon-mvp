// Bundled against the shim by ./e2e-node-net-dns-http-tls.test.ts into the fixture app's page script: what `http2` answers with
// no connection. The default settings, the bytes `getPackedSettings` makes of a fixed set (in Node's order of setting
// identifiers), `getUnpackedSettings` reading them back from a Buffer and from a view of other bytes, and the errors Node
// gives for a value or a length that cannot be a setting. Node 24 gives the same answers to every case.
import * as http2 from 'http2'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a call that should have thrown threw, in the fields an app branches on; `threw: false` when it returned. */
export type Raised = { threw: false } | { threw: true, name: string, code: string | undefined, message: string }

export interface Http2SettingsResults {
  readonly defaults?: Outcome<Record<string, number | boolean>>
  /** `getPackedSettings` of a set with every kind of setting: the class it returns, its length and its bytes in hex, and the bytes of two smaller sets. */
  readonly packed?: Outcome<{ className: string, length: number, hex: string, empty: string, single: string, custom: string }>
  /** `getUnpackedSettings` of those bytes, of a view, of a setting Node has no name for, and of nothing. */
  readonly unpacked?: Outcome<{ roundTrip: Record<string, unknown>, fromView: Record<string, unknown>, unknownSetting: Record<string, unknown>, nothing: Record<string, unknown> }>
  /** What the two functions refuse. */
  readonly errors?: Outcome<Record<string, Raised>>
  /** A few of the names the module exports as constants. */
  readonly constants?: Outcome<{ statusHeader: string, ok: number, maxFrameSizeSetting: number, sensitiveHeaders: string }>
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

const hexOf = (bytes: Uint8Array): string => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')

/** Every setting Node names, each away from its default so a setting that was dropped or misplaced changes the bytes. */
const SETTINGS = {
  headerTableSize: 8192,
  enablePush: false,
  initialWindowSize: 1 << 20,
  maxFrameSize: 32768,
  maxConcurrentStreams: 100,
  maxHeaderListSize: 65536,
  enableConnectProtocol: true
}

const loosePack = http2.getPackedSettings as unknown as (settings?: unknown) => Uint8Array
const looseUnpack = http2.getUnpackedSettings as unknown as (packed?: unknown) => Record<string, unknown>

function defaults (): NonNullable<Http2SettingsResults['defaults']> {
  return http2.getDefaultSettings() as unknown as Record<string, number | boolean>
}

function packed (): NonNullable<Http2SettingsResults['packed']> {
  const bytes = http2.getPackedSettings(SETTINGS)
  return {
    className: bytes.constructor.name,
    length: bytes.length,
    hex: hexOf(bytes),
    empty: hexOf(http2.getPackedSettings({})),
    single: hexOf(http2.getPackedSettings({ enablePush: true })),
    custom: hexOf(loosePack({ customSettings: { 10: 5 } }))
  }
}

function unpacked (): NonNullable<Http2SettingsResults['unpacked']> {
  return {
    roundTrip: looseUnpack(http2.getPackedSettings(SETTINGS)),
    fromView: looseUnpack(new Uint8Array([0, 3, 0, 0, 0, 100])),
    unknownSetting: looseUnpack(new Uint8Array([0, 99, 0, 0, 0, 1])),
    nothing: looseUnpack(new Uint8Array(0))
  }
}

function errors (): NonNullable<Http2SettingsResults['errors']> {
  return {
    frameSizeBelowTheMinimum: raises(() => loosePack({ maxFrameSize: 100 })),
    enablePushNotABoolean: raises(() => loosePack({ enablePush: 1 })),
    headerTableSizeNegative: raises(() => loosePack({ headerTableSize: -1 })),
    connectProtocolNotABoolean: raises(() => loosePack({ enableConnectProtocol: 'y' })),
    settingsNotAnObject: raises(() => loosePack(5)),
    lengthNotAMultipleOfSix: raises(() => looseUnpack(new Uint8Array([1, 2, 3]))),
    unpackNotABuffer: raises(() => looseUnpack('x'))
  }
}

function constants (): NonNullable<Http2SettingsResults['constants']> {
  return {
    statusHeader: http2.constants.HTTP2_HEADER_STATUS,
    ok: http2.constants.HTTP_STATUS_OK,
    maxFrameSizeSetting: http2.constants.NGHTTP2_SETTINGS_MAX_FRAME_SIZE,
    sensitiveHeaders: typeof http2.sensitiveHeaders
  }
}

async function run (): Promise<Http2SettingsResults> {
  return {
    defaults: await attempt(defaults),
    packed: await attempt(packed),
    unpacked: await attempt(unpacked),
    errors: await attempt(errors),
    constants: await attempt(constants)
  }
}

;(globalThis as unknown as { http2SettingsE2e: { run: () => Promise<Http2SettingsResults> } }).http2SettingsE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
