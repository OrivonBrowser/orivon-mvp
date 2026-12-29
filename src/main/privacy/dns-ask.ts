// Where `orivon.net.resolve` asks, read from the person's Secure DNS setting for every question
// (../../broker/dns/options.ts). Orivon's own DNS-over-HTTPS request is made as its other requests about a site are:
// on the system's proxy while the whole browser is on a tunnel, else in the default session.

import { getServers } from 'node:dns'
import type { Net } from 'electron'
import type { DnsResolveOptions } from '../../broker/dns/options.js'
import { isFoundName } from '../route/found-names.js'
import { directLookupSession } from '../route/lookup-session.js'
import { namesVerifierHost } from '../route/verifier-name-guard.js'
import { neverAsked, postDnsMessage, whereToAsk } from './dns-doh.js'
import { secureDnsAnswering, secureDnsChoice } from './install-privacy-net.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** Test builds only: the servers standing in for this computer's, so a suite asks none of the network's. */
function systemServers (): readonly string[] {
  const stand = SEAM_ENABLED ? process.env['ORIVON_TEST_DNS_SERVERS'] : undefined
  return stand === undefined ? getServers() : stand.split(',')
}

export function dnsResolveOptions (net: Pick<Net, 'fetch'>): DnsResolveOptions {
  return {
    where: (routed) => whereToAsk(routed, secureDnsChoice(), secureDnsAnswering()),
    post: async (url, query, signal) => {
      const direct = directLookupSession()
      return await postDnsMessage(async (target, init) => direct === undefined ? await net.fetch(target, init) : await direct.fetch(target, init), url, query, signal)
    },
    systemServers,
    servesName: (hostname) => neverAsked(hostname, { served: (name) => namesVerifierHost(`https://${name}/`), found: isFoundName })
  }
}
