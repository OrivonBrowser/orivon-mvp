// The one door core uses to start the main side of the packages that carry the settings and the switch an earlier version kept for a service which now runs as a package: each
// package's own door does the carry, and core names none of them. Tied to Electron only through what the inputs give.
import { installHeliosPackage } from './helios/main/index.js'
import type { HeliosInputs } from './helios/main/index.js'

export type CarryInputs = HeliosInputs

/** Starts the carry of every package that has one. Called once, when the standards install. */
export function carryEarlierSettings (inputs: CarryInputs): void {
  installHeliosPackage(inputs)
}
