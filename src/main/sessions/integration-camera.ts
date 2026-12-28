// The seam between an installed Account's host session and the record of what the person granted it: the session asks, for its own
// principal, whether the Account may use the camera in its panel now, and whoever holds the registry binds the answer. Sessions must not
// import the integrations' stores, so this file is the only thing both import. Types and one slot; no electron value.

/** What an installed Account's session asks of the browser's record, always by the principal of the session it runs in. */
export interface IntegrationCamera {
  /** True only while the principal is an installed Account that holds its camera grant and whose origin still leaves it a panel. Read at every decision, never kept. */
  readonly mayUse: (principal: string) => boolean
}

let bound: IntegrationCamera | undefined

/** Binds the record's answer, or unbinds with `undefined`. Until it is bound every host's answer is no. */
export function bindIntegrationCamera (camera: IntegrationCamera | undefined): void {
  bound = camera
}

export const integrationCamera = (): IntegrationCamera | undefined => bound
