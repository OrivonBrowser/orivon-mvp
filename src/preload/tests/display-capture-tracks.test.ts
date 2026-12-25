// The page-world half of the screen-share wrapper (../display-capture-page.ts): every track the page comes to hold of a
// share, a clone or an element's copy among them, is handed to the other world, and no `then` of the page's sees a stream.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({ executeInMainWorld: vi.fn() }))
vi.mock('electron', () => ({
  contextBridge: { executeInMainWorld: bridge.executeInMainWorld },
  ipcRenderer: { invoke: vi.fn(), send: vi.fn(), on: vi.fn() }
}))

type Result = { ok: boolean, share?: string }
type Share = (options: object, callNow: (onSettled: (outcome: object) => Result) => void) => Promise<Result>
type Keep = (holder: unknown, share: string) => boolean

// As the real class: an EventTarget whose state is read through a prototype getter, with an id that is its own.
class FakeTrackType extends EventTarget {
  static made = 0
  state?: string
  named?: string
  get id (): string { return this.named ??= `track-${++FakeTrackType.made}` }
  get readyState (): string { return this.state ?? 'live' }
  clone (): FakeTrackType { return Object.create(Object.getPrototypeOf(this) as object) as FakeTrackType }
  stop (): void { this.state = 'ended' }
}
class FakeStreamType extends EventTarget {
  constructor (readonly tracks: FakeTrackType[] = []) { super() }
  getTracks (): FakeTrackType[] { return [...this.tracks] }
  getVideoTracks (): FakeTrackType[] { return this.getTracks() }
  addTrack (track: FakeTrackType): void { this.tracks.push(track) }
  /** As the browser does when an element's source arrives: the track is added, then the event fires. */
  arrive (track: FakeTrackType): void { this.addTrack(track); this.dispatchEvent(new FakeTrackEvent('addtrack', track)) }
  clone (): FakeStreamType { return new FakeStreamType(this.tracks.map((track) => Object.create(Object.getPrototypeOf(track) as object) as FakeTrackType)) }
}
class FakeTrackEvent extends Event {
  readonly #track: FakeTrackType
  constructor (type: string, track: FakeTrackType) { super(type); this.#track = track }
  get track (): FakeTrackType { return this.#track }
}
class FakeMedia {
  held: unknown
  get srcObject (): unknown { return this.held ?? null }
  set srcObject (value: unknown) { this.held = value }
  /** As the browser's: new track objects over the source's capture, keeping each track's id. */
  captureStream (): FakeStreamType {
    const source = this.held instanceof FakeStreamType ? this.held.getTracks() : []
    return new FakeStreamType(source.map((track) => Object.assign(new FakeTrackType(), { named: track.id })))
  }
}
class FakeDocument { createElement (_tag: string): object { return Object.create(FakeMedia.prototype) as object } }
class FakeDevices { getDisplayMedia (_options?: unknown): Promise<unknown> { return Promise.resolve(undefined) } }

const natives = { track: FakeTrackType.prototype.clone, stream: FakeStreamType.prototype.clone, capture: FakeMedia.prototype.captureStream }

async function wrapped (native: () => Promise<unknown>, isolated: Share, keep: Keep): Promise<FakeDevices> {
  FakeDevices.prototype.getDisplayMedia = native
  // The wrapper replaces these on the prototypes: each install starts from the browser's own.
  FakeTrackType.prototype.clone = natives.track
  FakeStreamType.prototype.clone = natives.stream
  FakeMedia.prototype.captureStream = natives.capture
  vi.stubGlobal('MediaDevices', FakeDevices)
  vi.stubGlobal('MediaStreamTrack', FakeTrackType)
  vi.stubGlobal('MediaStream', FakeStreamType)
  vi.stubGlobal('MediaStreamTrackEvent', FakeTrackEvent)
  vi.stubGlobal('Document', FakeDocument)
  vi.stubGlobal('HTMLMediaElement', FakeMedia)
  vi.stubGlobal('document', new FakeDocument())
  const devices = new FakeDevices()
  vi.stubGlobal('navigator', { mediaDevices: devices })
  const { installDisplayCapture } = await import('../display-capture.js')
  installDisplayCapture()
  const call = bridge.executeInMainWorld.mock.calls.at(-1)?.[0] as { func: (share: Share, keep: Keep) => void }
  call.func(isolated, keep)
  return devices
}

beforeEach(() => {
  vi.resetModules()
  bridge.executeInMainWorld.mockReset()
  vi.stubGlobal('crypto', { getRandomValues: (words: Uint32Array) => words.fill(7) })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('the tracks of a share the page ends up holding', () => {
  /** A keeper that notes which tracks it was given under which share. */
  function keeper (accepts = true): Keep & { readonly given: Array<{ track: FakeTrackType, share: string }> } {
    const given: Array<{ track: FakeTrackType, share: string }> = []
    return Object.assign((holder: unknown, share: string): boolean => {
      for (const track of (holder as { srcObject: FakeStreamType }).srcObject.getTracks()) given.push({ track, share })
      return accepts
    }, { given })
  }
  /** Shares `tracks` in turn, one share for each list, named `s1`, `s2`, ... */
  async function sharing (keep: Keep, ...lists: FakeTrackType[][]): Promise<FakeStreamType[]> {
    let count = 0
    let calls = 0
    const devices = await wrapped(
      function () { return Promise.resolve(new FakeStreamType(lists[calls++] ?? [])) },
      (_options, callNow) => new Promise((resolve) => { callNow(() => { const result = { ok: true, share: `s${++count}` }; resolve(result); return result }) }),
      keep
    )
    const streams: FakeStreamType[] = []
    for (let index = 0; index < lists.length; index++) streams.push(await devices.getDisplayMedia({ video: true }) as FakeStreamType)
    return streams
  }
  const shown = (stream: FakeStreamType): FakeTrackType => stream.getTracks()[0]!

  it('keeps a clone of a track, and one of a clone', async () => {
    const keep = keeper()
    const [stream] = await sharing(keep, [new FakeTrackType()])
    const first = (shown(stream!) as unknown as MediaStreamTrack)
    const proto = globalThis.MediaStreamTrack.prototype
    const clone = proto.clone.call(first)
    const again = proto.clone.call(clone)
    expect(keep.given.map((each) => [each.track, each.share])).toEqual([[clone, 's1'], [again, 's1']])
  })

  it('keeps the copy an element gives of a share it plays, at once or when the source arrives, and that copy\'s clones', async () => {
    const keep = keeper()
    const [stream] = await sharing(keep, [new FakeTrackType()])
    const element = new FakeMedia()
    element.srcObject = stream
    const now = (FakeMedia.prototype.captureStream.call(element))
    expect(keep.given).toEqual([{ track: shown(now), share: 's1' }])
    const later = FakeMedia.prototype.captureStream.call(new FakeMedia())
    const arriving = Object.assign(new FakeTrackType(), { named: shown(stream!).id })
    later.arrive(arriving)
    expect(keep.given.at(-1)).toEqual({ track: arriving, share: 's1' })
    const clone = globalThis.MediaStreamTrack.prototype.clone.call(shown(now) as never)
    expect(keep.given.at(-1)).toEqual({ track: clone, share: 's1' })
  })

  it('keeps a copy that has left the stream by the time the stream says it arrived', async () => {
    const keep = keeper()
    const [stream] = await sharing(keep, [new FakeTrackType()])
    const later = FakeMedia.prototype.captureStream.call(new FakeMedia())
    const arriving = Object.assign(new FakeTrackType(), { named: shown(stream!).id })
    later.dispatchEvent(new FakeTrackEvent('addtrack', arriving))
    expect(keep.given).toEqual([{ track: arriving, share: 's1' }])
  })

  it('files each track of a mixed stream\'s clone under the share it came from', async () => {
    const keep = keeper()
    const [a, b] = await sharing(keep, [new FakeTrackType()], [new FakeTrackType()])
    const own = new FakeTrackType()
    const mixed = new FakeStreamType([shown(a!), own, shown(b!)])
    const copies = (globalThis.MediaStream.prototype.clone.call(mixed as never) as unknown as FakeStreamType).getTracks()
    expect(keep.given.map((each) => [each.track, each.share])).toEqual([[copies[0], 's1'], [copies[2], 's2']])
  })

  it('stops a clone the other world does not keep, and leaves a track of no share alone', async () => {
    const keep = keeper(false)
    const [stream] = await sharing(keep, [new FakeTrackType()])
    const proto = globalThis.MediaStreamTrack.prototype
    expect(proto.clone.call(shown(stream!) as never).readyState).toBe('ended')
    expect(shown(stream!).readyState).toBe('live')
    expect(proto.clone.call(new FakeTrackType() as never).readyState).toBe('live')
  })

  it('gives a stream no `then` of the page\'s to be looked up through', async () => {
    await sharing(keeper(), [new FakeTrackType()])
    const own = Object.getOwnPropertyDescriptor(globalThis.MediaStream.prototype, 'then')
    expect(own).toEqual({ value: undefined, writable: false, configurable: false, enumerable: false })
  })
})
