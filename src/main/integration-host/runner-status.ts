// The status line the node-runner sheet shows in the browser's own frame: whether the node's host runs, in words, read from the lifetime
// manager's state and the health it adds. The node's own page says the rest (progress, peers, disk). No Electron.
import type { HostedCondition, LifetimeState } from '../../integrations/lifetime.js'

export interface RunnerStatusFacts {
  readonly state: LifetimeState
  readonly condition: HostedCondition | undefined
  /** The person gave the integration Background execution, so its host runs with or without this sheet. */
  readonly background: boolean
}

export function runnerStatusWords ({ state, condition, background }: RunnerStatusFacts): string {
  if (condition?.status === 'failing') return `Failing: ${condition.reason}`
  // A host Orivon could not start is not a setup the person owes: its reason alone, as the popup and the Health view say it.
  if (condition?.status === 'needs-setup') return condition.startFailed === true ? condition.reason : `Needs setup: ${condition.reason}`
  switch (state) {
    case 'running':
      return background ? 'Running in the background' : 'Running'
    case 'starting':
      return 'Starting'
    case 'sleeping':
      return 'Stopping'
    case 'idle':
    case 'failed':
      return 'Not running'
  }
}

/** What a person reads when the host of a runner could not be started, for each reason the pool gives. */
export function startRefusalWords (reason: string): string {
  switch (reason) {
    case 'private-window': return 'It is not allowed in private windows. Allow it from a normal window.'
    case 'at-capacity': return 'Too many integrations are running. Close one and try again.'
    case 'ending':
    case 'restarting': return 'It is being restarted. Try again in a moment.'
    case 'closed': return 'The browser is closing.'
    default: return 'It did not start.'
  }
}
