// The definitions of the codes the agent offers tools for, as the browser ships them: the page builds its tools from the same files the browser checks
// every call against, and from nothing it was told at run time. A code with no definition here has no tool.
import type { StandardModule } from '../../../../standards/module-format.js'
import ipfs from '../../../../standards/official/ipfs-0-2.json'
import names from '../../../../standards/official/names-0-2.json'
import swarm from '../../../../standards/official/swarm-0-4.json'
import webFetch from '../../../../standards/official/web-fetch-0-1.json'

const MODULES: Readonly<Record<string, StandardModule>> = Object.freeze({
  WEB_FETCH_0_1: webFetch as unknown as StandardModule,
  NAMES_0_2: names as unknown as StandardModule,
  IPFS_0_2: ipfs as unknown as StandardModule,
  SWARM_0_4: swarm as unknown as StandardModule
})

/** The module that defines `code`, or undefined when the agent has no tool for it. */
export const moduleOf = (code: string): StandardModule | undefined => Object.hasOwn(MODULES, code) ? MODULES[code] : undefined
