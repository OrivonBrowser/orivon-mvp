// The half of the screen-share wrapper that runs in the page's own world (./display-capture.ts is the other half):
// it makes the real call, and hands the other world every track the page holds of a share.

/** What the main world asks of this one for a call: whether the page wants audio, and the hints the picker opens on. */
export interface ShareOptions {
  readonly audio: boolean
  readonly hints: Record<string, unknown>
}

/** What the main world's call came to: the stream, held by a detached element, or the refusal read from its error. */
export type CallOutcome = { readonly ok: true, readonly holder: unknown } | { readonly ok: false, readonly name: string, readonly message: string }

/**
 * Starts the real call in the main world, once, and hands its outcome to the callback, whose answer comes back to the
 * main world at once: the page's promise settles in the turn the call did, which a capture controller needs.
 */
export type CallNow = (onSettled: (outcome: CallOutcome) => ShareResult) => void

/**
 * `share` is the id the main world and the hand-off of a track name a share by; the ticket's nonce never leaves this world.
 * `firstFrame` says the person chooses in the system's dialog now, so the page's call waits for the capture's first frame.
 */
export type ShareResult = { readonly ok: true, readonly share: string, readonly firstFrame?: true } | { readonly ok: false, readonly name: string, readonly message: string }

/**
 * Runs in the page's main world through `contextBridge.executeInMainWorld`, so it closes over nothing from this
 * module. `shareInOtherWorld` and `keepInOtherWorld` are that module's functions. The real
 * `getDisplayMedia` call is made here, by `callNow`, from natives captured before any page script ran, so that the
 * page's `CaptureController` binds to it (see src/main/display-capture/DESIGN.md).
 */
export function wrapInMainWorld (shareInOtherWorld: (options: ShareOptions, callNow: CallNow) => Promise<ShareResult>, keepInOtherWorld: (holder: unknown, share: string) => boolean): void {
  'strict in the page'
  // `MediaDevices` is exposed to secure contexts only: an error page and a blank page have none, and nothing to wrap.
  if (typeof MediaDevices === 'undefined') return
  const devices = MediaDevices.prototype
  const nativeGetDisplayMedia = devices.getDisplayMedia
  const trackProto = MediaStreamTrack.prototype
  const nativeTrackClone = trackProto.clone
  const nativeStop = trackProto.stop
  const streamProto = MediaStream.prototype
  const nativeStreamClone = streamProto.clone
  const nativeGetTracks = streamProto.getTracks
  const nativeGetVideoTracks = streamProto.getVideoTracks
  const nativeAddTrack = streamProto.addTrack
  const idOf = Object.getOwnPropertyDescriptor(trackProto, 'id')?.get
  const mediaProto = HTMLMediaElement.prototype as unknown as { captureStream?: (...args: unknown[]) => unknown }
  const nativeCaptureStream = mediaProto.captureStream
  const addedTrackOf = typeof MediaStreamTrackEvent === 'function' ? Object.getOwnPropertyDescriptor(MediaStreamTrackEvent.prototype, 'track')?.get : undefined
  const weakGet = WeakMap.prototype.get
  const weakSet = WeakMap.prototype.set
  const NativeMediaStream = MediaStream
  const readyStateOf = Object.getOwnPropertyDescriptor(trackProto, 'readyState')?.get
  const nativeListen = EventTarget.prototype.addEventListener
  const nativeUnlisten = EventTarget.prototype.removeEventListener
  const nativeCloseFrame = typeof VideoFrame === 'function' ? VideoFrame.prototype.close : undefined
  const NativeProcessor = (globalThis as { MediaStreamTrackProcessor?: new (init: object) => object }).MediaStreamTrackProcessor
  const readableOf = typeof NativeProcessor === 'function' ? Object.getOwnPropertyDescriptor(NativeProcessor.prototype, 'readable')?.get : undefined
  const nativeGetReader = typeof ReadableStream === 'function' ? ReadableStream.prototype.getReader : undefined
  const nativeRead = typeof ReadableStreamDefaultReader === 'function' ? ReadableStreamDefaultReader.prototype.read : undefined
  const nativeCancel = typeof ReadableStreamDefaultReader === 'function' ? ReadableStreamDefaultReader.prototype.cancel : undefined
  const nativeThen = Promise.prototype.then
  const nativeCreateElement = Document.prototype.createElement
  const setSource = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject')?.set
  const domName = Object.getOwnPropertyDescriptor(DOMException.prototype, 'name')?.get
  const domMessage = Object.getOwnPropertyDescriptor(DOMException.prototype, 'message')?.get
  const ownDescriptor = Object.getOwnPropertyDescriptor
  const define = Object.defineProperty
  const create = Object.create as (proto: null) => Record<PropertyKey, unknown>
  const keysOf = Object.keys
  const isArray = Array.isArray
  const iteratorKey = Symbol.iterator
  const speciesKey = Symbol.species
  /** The page's own `MediaDevices`, the only one the real call is made on: another realm's is not this tab's top frame. */
  const pageDevices = navigator.mediaDevices
  const NativeJSON = JSON
  const parse = JSON.parse
  const stringify = JSON.stringify
  const NativePromise = Promise
  const NativeDOMException = DOMException
  const NativeTypeError = TypeError
  if (typeof nativeGetDisplayMedia !== 'function' || typeof setSource !== 'function' || typeof domName !== 'function' || typeof domMessage !== 'function') return
  const call = Reflect.apply
  const construct = Reflect.construct
  /** The share each track the page was handed belongs to, and the same by track id: the browser's copy of a track keeps its id. */
  const shares = new WeakMap<object, string>()
  const sharesById = create(null) as Record<string, string>
  // A promise resolved with a stream looks up `then` on it first, which would run page code holding the real stream.
  define(streamProto, 'then', { value: undefined, writable: false, configurable: false })
  const read = (source: unknown, key: string): unknown => {
    try { return source === null || source === undefined ? undefined : (source as Record<string, unknown>)[key] } catch { return undefined }
  }
  const copy = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return typeof value === 'function' ? true : value
    try { return call(parse, NativeJSON, [call(stringify, NativeJSON, [value])]) } catch { return true }
  }
  /** The data of a copy with no prototype and no accessor, arrays included, so converting it for the real call runs no page code. */
  const bare = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value
    const source = value as Record<string, unknown>
    if (isArray(value)) {
      const list: unknown[] = []
      for (let index = 0; index < value.length; index++) list[index] = bare(value[index])
      const iterate = (): unknown => {
        let next = 0
        const iterator = create(null)
        iterator.next = (): unknown => {
          const step = create(null)
          step.done = next >= list.length
          step.value = next < list.length ? list[next++] : undefined
          return step
        }
        return iterator
      }
      define(list, iteratorKey, { value: iterate })
      return list
    }
    const out = create(null)
    for (const key of keysOf(source)) out[key] = bare(source[key])
    return out
  }
  const bareCopy = (value: unknown): unknown => { try { return bare(copy(value)) } catch { return true } }
  /** A hint the page gave as a string, or as `{ ideal }` / `{ exact }`, when it is one of `allowed`. */
  const choice = (value: unknown, allowed: readonly string[]): string | undefined => {
    const text = typeof value === 'string' ? value : (typeof read(value, 'ideal') === 'string' ? read(value, 'ideal') : read(value, 'exact'))
    return typeof text === 'string' && allowed.includes(text) ? text : undefined
  }
  const idFor = (track: object): string | undefined => {
    try { return typeof idOf === 'function' ? call(idOf, track, []) as string : undefined } catch { return undefined }
  }
  const tracksOf = (stream: unknown): MediaStreamTrack[] => call(nativeGetTracks, stream, []) as MediaStreamTrack[]
  const shareOf = (track: unknown): string | undefined => {
    if (track === null || typeof track !== 'object') return undefined
    const known = call(weakGet, shares, [track]) as string | undefined
    if (known !== undefined) return known
    const id = idFor(track)
    return id === undefined ? undefined : sharesById[id]
  }
  const register = (track: MediaStreamTrack, share: string): void => {
    call(weakSet, shares, [track, share])
    const id = idFor(track)
    if (id !== undefined) sharesById[id] = share
  }
  /** Gives the other world a track of a share so Stop reaches it; one it cannot take is stopped here. Every step is a captured native. */
  const handOver = (track: MediaStreamTrack, share: string): void => {
    register(track, share)
    let kept = false
    try {
      const stream = construct(NativeMediaStream, []) as MediaStream
      call(nativeAddTrack, stream, [track])
      const holder = call(nativeCreateElement, document, ['video'])
      call(setSource as (value: unknown) => void, holder, [stream])
      kept = keepInOtherWorld(holder, share) === true
    } catch { /* not kept */ }
    if (!kept) call(nativeStop, track, [])
  }
  /**
   * `then` on a native promise with the page unable to stand in for it: the promise names its own constructor and
   * species, so no `Promise` property the page changed is read.
   */
  const whenSettled = (promise: unknown, onValue: (value: never) => void, onReason: (reason: unknown) => void): void => {
    const Derived = function (this: unknown, executor: (resolve: () => void, reject: () => void) => void): void { executor(() => {}, () => {}) }
    define(Derived, speciesKey, { value: Derived })
    define(promise, 'constructor', { value: Derived })
    call(nativeThen, promise, [onValue, onReason])
  }
  /** The name and message of a native rejection, read with the getters captured at install. */
  const refusalOf = (error: unknown): CallOutcome => {
    try {
      return { ok: false, name: call(domName, error, []) as string, message: call(domMessage, error, []) as string }
    } catch {
      // Not a DOMException: the conversion of the options failed, which is a TypeError whose message is its own property.
      let message: unknown
      try { message = ownDescriptor(error as object, 'message')?.value } catch { message = undefined }
      return { ok: false, name: 'TypeError', message: typeof message === 'string' ? message : 'Failed to start capture' }
    }
  }
  const refuse = (name: string, message: string): unknown =>
    name === 'TypeError' ? construct(NativeTypeError, [message]) : construct(NativeDOMException, [message, name])
  /**
   * Waits for the first frame of the stream's video on a clone of its track that no one else holds, then calls `onFrame`;
   * `onEnded` when the track ends first (a cancel in the system dialog) or the read fails. Calls `onFrame` at once when
   * there is nothing to read with, which hands the page its stream sooner and nothing else.
   */
  const awaitFirstFrame = (stream: MediaStream, onFrame: () => void, onEnded: () => void): void => {
    let probe: MediaStreamTrack | undefined
    let reader: unknown
    let track: MediaStreamTrack | undefined
    let settled = false
    const live = (): boolean => {
      try { return track === undefined || (typeof readyStateOf === 'function' ? call(readyStateOf, track, []) : (track as { readyState?: unknown }).readyState) !== 'ended' } catch { return true }
    }
    const release = (): void => {
      try { if (reader !== undefined && typeof nativeCancel === 'function') whenSettled(call(nativeCancel, reader, []), () => {}, () => {}) } catch { /* released with the track */ }
      try { if (probe !== undefined) call(nativeStop, probe, []) } catch { /* nothing left to stop */ }
    }
    // Answered once: at a frame while the page's track still runs, or when that track ends first (a cancel in the
    // system dialog, or Stop, which ends it before the person picked). The probe goes either way.
    const conclude = (gotFrame: boolean): void => {
      if (settled) return
      settled = true
      try { if (track !== undefined) call(nativeUnlisten, track, ['ended', onTrackEnded]) } catch { /* never listened */ }
      release()
      if (gotFrame && live()) onFrame(); else onEnded()
    }
    const onTrackEnded = (): void => { conclude(false) }
    try {
      track = typeof nativeGetVideoTracks === 'function' ? (call(nativeGetVideoTracks, stream, []) as MediaStreamTrack[])[0] : undefined
      if (track === undefined || typeof NativeProcessor !== 'function' || typeof readableOf !== 'function' || typeof nativeGetReader !== 'function' || typeof nativeRead !== 'function') { settled = true; onFrame(); return }
      try { call(nativeListen, track, ['ended', onTrackEnded]) } catch { /* the read still ends with the track */ }
      probe = call(nativeTrackClone, track, []) as MediaStreamTrack
      const init = create(null)
      init.track = probe
      reader = call(nativeGetReader, call(readableOf, construct(NativeProcessor, [init]), []), [])
      whenSettled(call(nativeRead, reader, []), (step: unknown) => {
        const gotFrame = read(step, 'done') !== true
        try { if (gotFrame && typeof nativeCloseFrame === 'function') call(nativeCloseFrame, read(step, 'value'), []) } catch { /* not a frame */ }
        conclude(gotFrame)
      }, () => { conclude(true) })
    } catch {
      conclude(true)
    }
  }
  // Index loops over every list of tracks: a `for of` would run an array iterator the page can replace.
  const stopAll = (stream: MediaStream): void => {
    try {
      const tracks = tracksOf(stream)
      for (let index = 0; index < tracks.length; index++) call(nativeStop, tracks[index] as MediaStreamTrack, [])
    } catch { /* nothing left to stop */ }
  }

  devices.getDisplayMedia = new Proxy(nativeGetDisplayMedia, {
    apply (target, self: unknown, args: unknown[]): Promise<MediaStream> {
      if (self !== pageDevices) return call(target, self, args) as Promise<MediaStream>
      const options = args[0]
      if (options !== undefined && options !== null && typeof options !== 'object' && typeof options !== 'function') {
        return Promise.reject(new TypeError("Failed to execute 'getDisplayMedia' on 'MediaDevices': The provided value is not of type 'DisplayMediaStreamOptions'."))
      }
      const video = read(options, 'video')
      const audio = read(options, 'audio')
      const controller = read(options, 'controller')
      if (video === false) {
        return Promise.reject(new TypeError("Failed to execute 'getDisplayMedia' on 'MediaDevices': Display capture requires video: video must not be false."))
      }
      const hints: Record<string, unknown> = {}
      const surface = choice(read(video, 'displaySurface'), ['browser', 'window', 'monitor'])
      if (surface !== undefined) hints.displaySurface = surface
      if (typeof read(options, 'preferCurrentTab') === 'boolean') hints.preferCurrentTab = read(options, 'preferCurrentTab')
      for (const key of ['selfBrowserSurface', 'systemAudio', 'monitorTypeSurfaces']) {
        const value = choice(read(options, key), ['include', 'exclude'])
        if (value !== undefined) hints[key] = value
      }
      const asked = audio !== undefined && audio !== false && audio !== null
      // The options of the real call, built now so that converting them later reads data and runs no page code. A
      // controller is passed as given: the browser checks it is a `CaptureController` and says so when it is not.
      const real = create(null)
      real.video = video === undefined || video === null ? true : bareCopy(video)
      real.audio = asked ? bareCopy(audio) : false
      if (controller !== undefined) real.controller = controller
      /** The stream the real call returned, kept for the page until the other world has taken its tracks. */
      let kept: MediaStream | undefined
      let started = false
      return new NativePromise<MediaStream>((resolve, reject) => {
        let done = false
        const fail = (reason: unknown): void => {
          if (done) return
          done = true
          const stream = kept
          kept = undefined
          if (stream !== undefined) stopAll(stream)
          reject(reason)
        }
        const finish = (result: ShareResult): void => {
          if (done) return
          if (!result.ok) { fail(refuse(result.name, result.message)); return }
          const stream = kept
          if (stream === undefined) { fail(refuse('AbortError', 'Failed to start capture')); return }
          const hand = (): void => {
            if (done) return
            done = true
            kept = undefined
            const tracks = tracksOf(stream)
            for (let index = 0; index < tracks.length; index++) register(tracks[index] as MediaStreamTrack, result.share)
            resolve(stream)
          }
          if (result.firstFrame === true) awaitFirstFrame(stream, hand, () => { fail(refuse('NotAllowedError', 'Permission denied')) })
          else hand()
        }
        const callNow: CallNow = (onSettled) => {
          if (started) return
          started = true
          const settle = (outcome: CallOutcome): void => {
            try { finish(onSettled(outcome)) } catch { fail(refuse('AbortError', 'Failed to start capture')) }
          }
          try {
            whenSettled(call(nativeGetDisplayMedia, pageDevices, [real]), (stream: MediaStream) => {
              let holder: HTMLVideoElement
              try {
                holder = call(nativeCreateElement, document, ['video']) as HTMLVideoElement
                call(setSource, holder, [stream])
              } catch {
                stopAll(stream)
                settle({ ok: false, name: 'AbortError', message: 'Failed to start capture' })
                return
              }
              kept = stream
              settle({ ok: true, holder })
            }, (error) => { settle(refusalOf(error)) })
          } catch (error) {
            settle(refusalOf(error))
          }
        }
        try {
          // A refusal before the call, or a failure of the bridge, comes through the promise; once the call is made the
          // answer comes with its outcome.
          whenSettled(shareInOtherWorld({ audio: asked, hints }, callNow), (result: ShareResult) => { if (!started) finish(result) }, fail)
        } catch (error) {
          fail(error)
        }
      })
    }
  })

  // A clone of a track the page was handed keeps the capture alive after the original is stopped, so the other world
  // is given it too. A clone of a stream carries the clones of its tracks, each of its own track's share.
  trackProto.clone = new Proxy(nativeTrackClone, {
    apply (target, self: unknown, args: unknown[]): MediaStreamTrack {
      const clone = call(target, self, args) as MediaStreamTrack
      const share = shareOf(self)
      if (share !== undefined) handOver(clone, share)
      return clone
    }
  })
  streamProto.clone = new Proxy(nativeStreamClone, {
    apply (target, self: unknown, args: unknown[]): MediaStream {
      const clone = call(target, self, args) as MediaStream
      const sources = tracksOf(self)
      const copies = tracksOf(clone)
      // Tracks are cloned in order, ended ones too; should the lists ever differ, every share found takes every copy.
      const paired = sources.length === copies.length
      for (let index = 0; index < sources.length; index++) {
        const share = shareOf(sources[index])
        if (share === undefined) continue
        for (let at = paired ? index : 0; at < (paired ? index + 1 : copies.length); at++) handOver(copies[at] as MediaStreamTrack, share)
      }
      return clone
    }
  })

  // A video or audio element playing a share gives out new track objects over the same capture, at once or when its
  // source arrives, and each one keeps the capture alive by itself.
  if (typeof nativeCaptureStream !== 'function') return
  const adoptTrack = (track: MediaStreamTrack): void => {
    const share = call(weakGet, shares, [track]) === undefined ? shareOf(track) : undefined
    if (share !== undefined) handOver(track, share)
  }
  const adopt = (stream: unknown): void => {
    const tracks = tracksOf(stream)
    for (let index = 0; index < tracks.length; index++) adoptTrack(tracks[index] as MediaStreamTrack)
  }
  mediaProto.captureStream = new Proxy(nativeCaptureStream, {
    apply (target, self: unknown, args: unknown[]): unknown {
      const stream = call(target, self, args)
      // Registered first and for the capture phase, so no listener of the page's runs before it; the event names a track
      // the page has taken off the stream since.
      call(nativeListen, stream as EventTarget, ['addtrack', (event: unknown) => {
        if (typeof addedTrackOf === 'function') try { adoptTrack(call(addedTrackOf, event, []) as MediaStreamTrack) } catch { /* not the browser's own event */ }
        adopt(stream)
      }, true])
      adopt(stream)
      return stream
    }
  })
}
