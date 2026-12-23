// Starts the read of the computer's proxy settings while Chromium is still starting, and hands that read to the mirror's first
// pass. The read waits on a program (`reg.exe`, `gsettings`, `scutil`) and needs no session, so it has no reason to wait for the
// browser to be ready. Tied to the operating system: the readers it picks start programs or open files.

import { parseLaunch } from '../../launch/launch-context.js'
import { environmentReader } from './read-environment.js'
import { readKdeSettings } from './read-kde-files.js'
import { commandRunner, PATIENT_READ_TIMEOUT_MS, READ_TIMEOUT_MS, readGnomeSettings, readMacosSettings, readWindowsSettings, runCommand, STAND_IN_TIMEOUT_MS } from './run-readers.js'
import { sourceOf } from './settings-source.js'
import type { SettingsSourceName, SystemSettings } from './settings-source.js'

/** Reads the settings once; never rejects. `patient`: a read made again after a failed one, which is given longer. */
export type SettingsReader = (patient?: boolean) => Promise<SystemSettings>

type Environment = Readonly<Record<string, string | undefined>>

const patientRun = commandRunner(PATIENT_READ_TIMEOUT_MS)
const standInRun = commandRunner(STAND_IN_TIMEOUT_MS)
const runFor = (patient: boolean | undefined): typeof runCommand => patient === true ? patientRun : runCommand

/** The reader of `source`, or undefined for `start`: the proxy a start names is read from the start (`settings-reader.ts`), never from this computer. */
export function readerFor (source: SettingsSourceName, env: Environment): SettingsReader | undefined {
  switch (source) {
    case 'gnome': return async (patient) => await readGnomeSettings(runFor(patient))
    case 'kde': return async (patient) => await readKdeSettings(undefined, undefined, patient === true ? PATIENT_READ_TIMEOUT_MS : READ_TIMEOUT_MS)
    case 'windows': return async (patient) => await readWindowsSettings(runFor(patient), process.env['SystemRoot'], standInRun)
    case 'macos': return async (patient) => await readMacosSettings(runFor(patient))
    case 'environment': return environmentReader(env)
    case 'start': return undefined
  }
}

/**
 * Starts `read` now. The reader it returns answers its first call with that read, whether it has ended or not, and every later
 * call with a read of its own, so the mirror's first pass awaits what is in flight and the passes after it see the settings as
 * they are then. A read that failed is the answer to that first call, as it would be had the read been made at that call.
 */
export function readEarly (read: SettingsReader | undefined): SettingsReader | undefined {
  if (read === undefined) return undefined
  // A reader never rejects; one that did must not leave a rejection nobody awaits yet, in a hook whose failure stops the start.
  let early: Promise<SystemSettings> | undefined = read().catch((): SystemSettings => ({ kind: 'unreadable' }))
  return async (patient) => {
    const started = early
    early = undefined
    return await (started ?? read(patient))
  }
}

/** A private session held to a tunnel follows no setting of this computer (`held` in the mirror), and a read of them would be for nothing. */
function heldToTunnel (argv: readonly string[]): boolean {
  const parsed = parseLaunch(argv, '')
  return parsed.ok && parsed.launch.kind === 'private' && parsed.launch.tunnel !== undefined
}

/** What the route subsystem starts before the browser is ready: the read of this computer's settings, unless this process follows none. */
export function startSystemRead (platform: string, env: Environment, argv: readonly string[]): SettingsReader | undefined {
  return heldToTunnel(argv) ? undefined : readEarly(readerFor(sourceOf(platform, env), env))
}
