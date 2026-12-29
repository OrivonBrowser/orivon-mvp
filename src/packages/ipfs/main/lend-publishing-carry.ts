// Lends the node's page the word an earlier version kept in the profile of whether the node held something published (`./publishing-carry.ts` makes the offer). A private session moves nothing.
import { noteProblem } from '../../../main/diagnostics/problem-hook.js'
import { CARRY_AREA } from '../../../main/integration-host/carry-offer.js'
import { lendHostOffer } from '../../../main/integration-host/host-offer-hook.js'
import { PUBLISHING_NOT_MOVED_WORDS, publishingCarryOffer } from './publishing-carry.js'

export function lendPublishingCarry ({ folder, principal }: { readonly folder: string, readonly principal: string }): void {
  lendHostOffer(principal, publishingCarryOffer({
    folder,
    say: (line) => { console.log(line) },
    refuse: (why) => { noteProblem({ area: CARRY_AREA, code: why, summary: PUBLISHING_NOT_MOVED_WORDS }) }
  }))
}
