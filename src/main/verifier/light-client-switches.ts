// What a choice of the person about the light client does to the verifier host: whether the client may run at all, and which of their changes put the host to
// sleep so that its next start builds its config afresh. The host itself, and what a view says, stay with the subsystem; this holds only the rules. No
// `electron` import: the host's controls come in.

export interface LightClientSwitchesDeps {
  /** Puts the host to sleep, so that its next request rebuilds its config. */
  readonly idleHost: () => void
  readonly startHost: () => void
  /** Whatever a view says may have changed. */
  readonly changed: () => void
}

export function createLightClientSwitches (deps: LightClientSwitchesDeps) {
  /** Whether the person has the light client on. Set once the settings are read; until then it is on. */
  let enabledByPerson: () => boolean = () => true
  /** Whether this run was started with the light client forced off from outside (`ORIVON_ETH_LIGHT_CLIENT=off`): no setting changes that. */
  const forcedOff = (): boolean => process.env['ORIVON_ETH_LIGHT_CLIENT'] === 'off'
  const switchedOff = (): boolean => forcedOff() || !enabledByPerson()
  /**
   * The person switched the light client on or off: applied at once. The host builds its config
   * when it starts, so it sleeps and its next request rebuilds it with the new choice. A host that sleeps stops the IPFS and Swarm nodes with it, as it does after ten idle minutes:
   * each starts again at the next ask. A `.eth` page open now says why it cannot load until the light client is on again.
   */
  const settingChanged = (): void => {
    deps.idleHost()
    deps.changed()
  }
  return {
    forcedOff,
    switchedOff,
    settingChanged,
    /** The person's setting, read each time the host builds its config and each time a view is drawn, so a change reaches the next start. */
    enableBy: (read: () => boolean): void => { enabledByPerson = read },
    /** Starts the host again, as a person's Restart on the light client's page asks. */
    restart: async (): Promise<void> => {
      deps.idleHost()
      deps.startHost()
    }
  }
}
