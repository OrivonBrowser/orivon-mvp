// How many pages the person has asked for since the run began: an address typed, a reload, Try again. A package lends the number
// to its host's page (`host-offer.ts`), which can then tell a person's asking from a read made in the background, as when it is
// time to stop waiting after a failure. Which page was asked for is never told. No Electron.

let asked = 0

export function notePageAsked (): void {
  asked += 1
}

export function pagesAsked (): number {
  return asked
}

let signedIn = 0

/** The person signed in to the system's proxy: what failed for want of it says nothing of its servers. */
export function noteProxySignIn (): void {
  signedIn += 1
}

export function proxySignInsGiven (): number {
  return signedIn
}
