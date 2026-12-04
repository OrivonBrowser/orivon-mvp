// The order of a Delete's steps, and the one step that forgets what the site was chosen for. No Electron: every step comes in, built from the
// dependencies of the machine it runs on, so the order, which is what keeps one step from undoing another, runs under plain vitest. See README.md.
import { Told } from './delete-site-data.js'
import type { DeleteStep } from './delete-site-data.js'
import type { IntegrationSteps } from './integration-steps.js'

/** Every step of a Delete, by what it forgets. A step that is not here is not part of a Delete: adding one adds a member. */
export interface DeleteParts {
  readonly integration: IntegrationSteps
  readonly offlineDownload: DeleteStep
  readonly offlineServing: DeleteStep
  readonly permissions: DeleteStep
  readonly sharedLibraries: DeleteStep
  readonly feedKeys: DeleteStep
  readonly choices: DeleteStep
  readonly loadChoices: DeleteStep
  readonly confirmedGrants: DeleteStep
  readonly accountSpecific: DeleteStep
  readonly onTheFly: DeleteStep
  readonly modelCalls: DeleteStep
  readonly extensions: DeleteStep
  readonly browserStorage: DeleteStep
  readonly files: DeleteStep
  readonly list: DeleteStep
}

/** The steps in the order they run. */
export function deleteStepsOf (parts: DeleteParts): DeleteStep[] {
  const { integration } = parts
  return [
    // First: the steps after it read what the records this version cannot read hold, and spare it, so the ones the person set aside are not spared.
    integration.keptRecords,
    // Before the permissions step takes the site's grants: only a list the site held is given back to its dashboard.
    integration.dashboardHeld,
    // An allowed app's download goes on after its tab closes and would pin the site again once the rest was deleted.
    parts.offlineDownload,
    parts.offlineServing,
    parts.permissions,
    parts.sharedLibraries,
    // After the grants: nothing of the site can ask the node for anything more. The files of an installed integration are its removal's to let go of.
    integration.keptFiles,
    parts.choices,
    parts.loadChoices,
    parts.confirmedGrants,
    // After the grants: a site that is connected again asks again, and is given an address anew. The choices of an installed integration stay with its grants.
    integration.walletConnections,
    // The grants of a site's own integrations to use an Account are the site's too, and no code grant holds them.
    parts.accountSpecific,
    // Its own integrations are ended and forgotten before the storage goes: nothing the site ran for itself keeps an id there to read back.
    parts.onTheFly,
    // Only what the person ticked, through the removal an install is taken back by, and before the storage: what goes never runs on over data that is gone.
    integration.integrations,
    // Once the removals are over: what a site keeps only while it has an integration here goes with the last one.
    integration.released,
    integration.removedConnections,
    integration.removedFiles,
    integration.removedFolders,
    // After the grants and the removals: a site that is let publish again makes a new key and a new address, and an address whose key is gone is never updated
    // again, so an integration that stays, or whose removal was refused, keeps its own.
    parts.feedKeys,
    // After the removals: an integration that went no longer holds its lasting addresses, and one that stays keeps its own.
    integration.addresses,
    // After the removal: a dashboard that stays installed and in use is given back the list its site's grants held.
    integration.keptDashboard,
    // After the integrations are removed: the record of calls to the person's AI models names the site and its integrations.
    parts.modelCalls,
    // The extensions the site carried that the person ticked, through the removal the Extensions view uses.
    parts.extensions,
    parts.browserStorage,
    parts.files,
    parts.list
  ]
}

export interface ChoicesDeps {
  readonly schemes: {
    /** The schemes the site itself was chosen for: the rows the browser made, never an installed integration that takes the same links. */
    readonly choicesOf: (origin: string) => readonly string[]
    /** Back to asking each time. The words of the refusal when a file of the registry cannot be used. */
    readonly forget: (scheme: string) => boolean | { readonly refused: string }
  }
  readonly forgetDevices: (origin: string) => void
  /** Forgets the tunnel route of the origin, when it has one. */
  readonly forgetRoute: (origin: string) => void
  readonly resetSettings: (origin: string) => void
}

/** The step that forgets where the site was chosen to take links, devices and tunnels. An installed integration that takes the links stays the active row. */
export function choicesStep (deps: ChoicesDeps): DeleteStep {
  return {
    name: 'link, device and tunnel choices',
    run: (origin) => {
      let refused: string | undefined
      for (const scheme of deps.schemes.choicesOf(origin)) {
        const done = deps.schemes.forget(scheme)
        if (typeof done === 'object') refused ??= done.refused
      }
      deps.forgetDevices(origin)
      deps.forgetRoute(origin)
      deps.resetSettings(origin)
      // After the rest: a link choice that stays is told in its own words, and the devices, route and settings are forgotten all the same.
      if (refused !== undefined) throw new Told(`Orivon could not take back the links the site was chosen to open. The choice stays recorded: it does nothing while the site is not allowed, and applies again only if the site is allowed again. ${refused}`)
    }
  }
}
