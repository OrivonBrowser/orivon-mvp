// What tells the verifier's server that a request is this browser's and not another program's on this computer: any program
// can connect to its port and write the headers Chromium writes, but none knows this run's secret. The proof is per host,
// so that one which followed a redirect away from the verifier names nothing but the host it was made for.

import { createHmac, timingSafeEqual } from 'node:crypto'

/** `secret` is this run's own, given to the shell and the verifier host alone (`own-read.ts`). */
export function browserProof (secret: string, host: string): string {
  return createHmac('sha256', secret).update(host).digest('base64url')
}

export function isBrowserProof (secret: string, host: string, given: string | readonly string[] | undefined): boolean {
  if (typeof given !== 'string') return false
  const offered = Buffer.from(given)
  const wanted = Buffer.from(browserProof(secret, host))
  return offered.length === wanted.length && timingSafeEqual(offered, wanted)
}
