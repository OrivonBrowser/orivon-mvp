// The profiles as the rest of the shell uses them: this process's own, the
// list, changes to them, and starting a browser for one. Starting one is
// handing it to another process (./peer-spawn.ts), so what this holds is the
// data and the request, never a second browser inside this one.
import { defaultTunnelOfBuild } from '../route/tunnel-keys.js'
import { copyPrivateExtensions, hasPrivateExtensions } from './private-extensions.js'
import { copyPrivateIntegrations } from './private-integrations.js'
import { copyPrivatePicture, hasPrivatePicture } from './private-picture.js'
import { removePrivateDir, createPrivateDir, leaveAddresses } from './private-session.js'
import { holdsTunnel, tunnelNameOf, tunnelToOpen } from './private-tunnel.js'
import { join } from 'node:path'
import { flagsFor, urlsFromArgv, DEFAULT_PROFILE_ID } from './launch-context.js'
import type { PrivateTunnel } from './launch-context.js'
import { spawnPeer } from './peer-spawn.js'
import { watchProfiles } from './profiles-watcher.js'
import type { ProfilesWatcher } from './profiles-watcher.js'
import type { Profile } from './profile-store.js'
import type { Outcome } from './profile-store.js'
import type { Runtime } from './start-launch.js'

export interface ProfileRow extends Profile {
  readonly running: boolean
  /** The profile this process is. */
  readonly current: boolean
}

export interface ProfileLook {
  readonly name: string
  readonly color: string
  readonly isPrivate: boolean
  /** The tunnel a private session is held to: it goes through nothing else, and cannot be set otherwise. */
  readonly tunnel?: PrivateTunnel
  /** Whether the chrome shows it: there is more than one profile, or this is a private session. */
  readonly shown: boolean
}

/** What opening a private window with a tunnel needs from the browser: its default tunnel, and a way to tell the person why no window opened. */
export interface PrivateTunnelSeam {
  readonly defaultKind: () => string
  readonly say: (message: string) => void
}

const NO_TUNNEL_SEAM: PrivateTunnelSeam = { defaultKind: defaultTunnelOfBuild, say: (message) => { console.warn(`[private] ${message}`) } }

export class ProfilesService {
  private readonly listeners = new Set<() => void>()
  private watcher: ProfilesWatcher | undefined

  /**
   * `kiosk`: this process is a kiosk, which starts no other browser: a second one would have the chrome the kiosk hides. `preferenceFiles` answers the files the packages' listings name as
   * preferences, which a private session starts with a copy of (`./package-preferences.ts`); asked for each private session, so the answer is the one of the build that is running.
   */
  constructor (private readonly runtime: Runtime, private readonly spawn: typeof spawnPeer = spawnPeer, private readonly kiosk: boolean, private readonly preferenceFiles: () => readonly string[], private readonly tunnels: PrivateTunnelSeam = NO_TUNNEL_SEAM) {}

  get isPrivate (): boolean {
    return this.runtime.isPrivate
  }

  /** The tunnel this process is held to, when it is a private session that is. */
  get tunnel (): PrivateTunnel | null {
    return this.runtime.launch.kind === 'private' ? this.runtime.launch.tunnel ?? null : null
  }

  list (): ProfileRow[] {
    return this.runtime.profiles.list().map((profile) => ({ ...profile, running: this.runtime.profiles.isRunning(profile.id), current: profile.id === this.runtime.profileId }))
  }

  /** How this process's profile shows in the chrome. */
  look (): ProfileLook {
    if (this.runtime.isPrivate) return { name: this.tunnel === null ? 'Private' : `Private with ${this.tunnelChoiceName() ?? 'a tunnel'}`, color: 'purple', isPrivate: true, ...(this.tunnel === null ? {} : { tunnel: this.tunnel }), shown: true }
    const own = this.runtime.profiles.read(this.runtime.profileId)
    return { name: own?.name ?? 'Profile', color: own?.color ?? 'blue', isPrivate: false, shown: this.runtime.profiles.list().length > 1 }
  }

  create (name: unknown, color: unknown): ReturnType<Runtime['profiles']['create']> {
    // The light client's checkpoint is public and a new profile starts faster, and safer, with it.
    const result = this.runtime.profiles.create(name, color, true)
    if (result.ok) this.notify()
    return result
  }

  rename (id: string, name: unknown): Outcome {
    const result = this.runtime.profiles.rename(id, name)
    if (result.ok) this.notify()
    return result
  }

  setColor (id: string, color: unknown): Outcome {
    const result = this.runtime.profiles.setColor(id, color)
    if (result.ok) this.notify()
    return result
  }

  /** Never the profile this process is: deleting the data of a browser that is running would only break it. */
  remove (id: string): Outcome {
    if (id !== DEFAULT_PROFILE_ID && id === this.runtime.profileId) return { ok: false, reason: 'running' }
    const result = this.runtime.profiles.remove(id)
    if (result.ok) this.notify()
    return result
  }

  /** Starts a browser for a profile, or opens a window in the one running (its second start hands over and stops). */
  open (id: string): boolean {
    if (this.kiosk || this.runtime.profiles.read(id) === null || (id === this.runtime.profileId && !this.runtime.isPrivate)) return false
    try {
      this.spawn(this.runtime.source, [...this.runtime.inherit, ...(id === DEFAULT_PROFILE_ID ? [] : flagsFor({ kind: 'profile', id }))])
      return true
    } catch (error) {
      console.error(`could not start the profile: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  /** Starts a private session: a fresh directory holding this profile's settings, and a process of its own for it. Deleted when it ends.
   * A shortcut calls this from an event handler, where a throw would end the browser: a failure is reported, not raised.
   * `url`, one address or several, is opened in it where it is an http or https address; anything else is dropped rather than passed on.
   * From a session held to a tunnel the new one is held to it too: a window opened from there never leaves it. */
  openPrivate (url?: string | readonly string[]): boolean {
    return this.startPrivate(url, this.tunnel ?? undefined)
  }

  /**
   * Starts a private session that goes through one tunnel only: `asked`, else the default tunnel, or the first installed one when the default is the person's own address. Its settings
   * begin with the tunnel on and fixed, and its process knows it from its first instant. From a session held to a tunnel it is that tunnel, whatever was asked.
   */
  openPrivateTunnel (url?: string | readonly string[], asked?: string): boolean {
    const wanted = this.tunnel ?? tunnelToOpen(this.runtime.dir, asked ?? this.tunnels.defaultKind())
    if (wanted === null) {
      this.tunnels.say('No tunnel is installed, so no private window was opened.')
      return false
    }
    return this.startPrivate(url, wanted)
  }

  /** What "Private window with <tunnel>" would call the tunnel it opens, or null when there is none to name. */
  tunnelChoiceName (): string | null {
    const wanted = this.tunnel ?? tunnelToOpen(this.runtime.dir, this.tunnels.defaultKind())
    return wanted === null ? null : tunnelNameOf(this.runtime.dir, wanted)
  }

  /** The identity seed file a private session started from here may open its integrations' sealed bytes with: this profile's, or the one this private session was itself lent, or none. */
  private identityToLend (): string | undefined {
    if (this.runtime.launch.kind === 'private') return this.runtime.launch.identity
    return join(this.runtime.dir, 'identity', 'seed.json')
  }

  private startPrivate (url: string | readonly string[] | undefined, tunnel: PrivateTunnel | undefined): boolean {
    if (this.kiosk) return false
    let dir: string | null = null
    try {
      const made = createPrivateDir(this.runtime.dir, this.runtime.launch.home, undefined, tunnel, this.preferenceFiles())
      dir = made
      copyPrivateIntegrations(this.runtime.dir, made)
      if (tunnel !== undefined && !holdsTunnel(made, tunnel)) {
        removePrivateDir(made)
        this.tunnels.say(`The tunnel ${tunnelNameOf(this.runtime.dir, tunnel) ?? `"${tunnel}"`} is not installed here, or is switched off or not allowed in private windows, so no private window was opened.`)
        return false
      }
      leaveAddresses(made, url === undefined ? [] : urlsFromArgv(typeof url === 'string' ? [url] : url))
      const start = (): void => {
        const identity = this.identityToLend()
        const child = this.spawn(this.runtime.source, [...this.runtime.inherit, ...flagsFor({ kind: 'private', dir: made, ...(tunnel === undefined ? {} : { tunnel }), ...(identity === undefined ? {} : { identity }) })])
        console.log(`[private] started a private session, process ${String(child.pid)}`)
        child.once('exit', (code, signal) => {
          console.log(`[private] a private session ended (code ${String(code)}, signal ${String(signal)})`)
          removePrivateDir(made)
        })
        child.once('error', () => { removePrivateDir(made) })
      }
      if (!hasPrivateExtensions(this.runtime.dir) && !hasPrivatePicture(this.runtime.dir)) {
        start()
        return true
      }
      console.log('[private] copying the extensions allowed in private windows and the new tab picture, then starting the session')
      // The copies can be tens of megabytes: they run without holding this window, and the session starts once they are done.
      void Promise.all([copyPrivateExtensions(this.runtime.dir, made), copyPrivatePicture(this.runtime.dir, made)]).then(start).catch((error: unknown) => {
        console.error(`could not start a private session: ${error instanceof Error ? error.message : String(error)}`)
        removePrivateDir(made)
      })
      return true
    } catch (error) {
      if (dir !== null) removePrivateDir(dir)
      console.error(`could not start a private session: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  onChange (listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Starts watching for a change another profile's own process makes to the
   * shared registry (profiles-watcher.ts's own header). Never called from a
   * plain `new ProfilesService(runtime)` in a test -- only main/index.ts's
   * real boot -- so no test gains a real `fs.watch` it did not ask for.
   * Idempotent.
   */
  startWatching (): void {
    if (this.watcher !== undefined) return
    this.watcher = watchProfiles(this.runtime.profiles.registryDir, () => { this.notify() })
  }

  /** Stops the watcher `startWatching` began, if any. Call once, at quit. */
  stopWatching (): void {
    this.watcher?.close()
    this.watcher = undefined
  }

  private notify (): void {
    for (const listener of [...this.listeners]) listener()
  }
}
