// The marks the site info draws for a page a Web3 Score provider judged and draws its verdict for: the graded mark in the
// provider's look and the mark its evaluation added, beside each other as the address bar draws them. A page the provider
// drew nothing for gets no marks here, as it gets none in the rest of the popup.
import type { SiteTrust } from '../../main/browsing/site-trust.js'
import { paintAddedMark, paintMark } from '../web3-shield.js'

export function providerMarks (trust: SiteTrust | null): HTMLElement | undefined {
  const look = trust?.look
  if (trust === null || look === undefined) return undefined
  const cluster = document.createElement('span')
  cluster.className = 'provider-marks'
  const graded = document.createElement('span')
  graded.className = 'web3-mark small'
  paintMark(graded, trust.displayedLevel, false, false, false, look)
  const added = document.createElement('span')
  added.className = 'web3-mark small'
  paintAddedMark(added, look)
  cluster.append(graded, added)
  return cluster
}
