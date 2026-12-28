# ADR-0273: the first window never waits for the packages a build carries

- **Status:** accepted
- **Date:** 2026-12-21
- **Type:** architecture
- **Decided by:** owner for the goal, a first window in about a second; AI recommendation for the shape

## Decision
The first window waits for none of the packages the build carries. The pass that adds them begins when that window is shown, or after 5 seconds when a start shows none; with nothing to add, it begins at once. Web pages wait for the first pass, at most 20 seconds (provisional), through a generic hold on the gate on web pages (`holdWebContent`). What an earlier version kept is brought into the registry after the pass, under the same hold; a pass that reaches the bound leaves payments to resume then, after the modes kept for earlier rows are given. The addresses a start was given are read once web pages may load.

## Context
Adding the packages in front of the window cost a first start seconds with nothing on screen. A page of the web cannot load without them: a new profile's content blocker is one package's extension, the `ipfs`, `bzz` and `web3` schemes have no "being added" state, and the background integrations read the rows when the gate opens.

## Alternatives considered
- Keep the window behind the pass: the window is what the person waits for, and the pass is work only a web page needs.
- Let web pages load beside the pass, with each scheme and the content blocker saying "being added": every one of them would need that state, and a first page would load unblocked.
- Hold requests rather than tabs: the gate is on tabs for the reasons `src/main/startup/DESIGN.md` gives.

## Reasoning
A next start has nothing to add, so its pass begins at once and waits for no window, and the hold costs it nothing seen. A first start shows the browser at once and keeps the guarantee that a page loads with what the build carries.

## Consequences
Until the pass ends, Settings lists no package row, a name under a package's namespace reads "Being added now", and an address typed is opened when the pass ends. A pass that never ends lets pages in at the bound, without its rows.

## Reversibility
- **Cost to reverse:** cheap
- **What would make us revisit:** a first pass long enough that waiting pages is the complaint, or a package a shell page needs before it can draw.
