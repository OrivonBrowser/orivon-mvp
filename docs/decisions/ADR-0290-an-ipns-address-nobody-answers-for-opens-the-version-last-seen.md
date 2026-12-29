# ADR-0290: An ipns:// address nobody answers for opens the version last seen

- **Status:** proposed
- **Date:** 2026-12-24
- **Type:** architecture
- **Decided by:** the owner's goal (a site and its data on the device open with the network gone); how it is judged is an AI recommendation accepted by default

## Decision

The IPFS reader keeps the newest signed record it saw of each IPNS key, in its page's own storage. A lookup asks the person's sources first, always. When none of them gives a newer record, the
kept one opens the site if its signature checks, the end it states has not passed and no newer sequence was seen. A record that has ended opens nothing, and the page says the day it ended.

While the computer says it is offline the sources get the wait a lookup gives a second answer (1.5 s); otherwise one source's own wait (15 s for the node). A source that forged a record is
told to the person, and the kept record is not used then.

## Context

A lookup nobody answers was asked again after the 32 s the node remembers a miss, longer than a mount has, so the load ended with no reason given, though every file of the site was on the device.

## Alternatives considered

- Open the kept version at once and look for a newer one behind it: quicker, but with a network the person would see an older page than the one published. Not chosen for them here.
- Keep only the content id: nothing would then say until when it holds. The record says so itself, signed by the key.
- Let a site that asks what a name points to now (`IPFS_0_3`) read the kept record too: its answer would say "now" of something that is not.

## Reasoning

It is no new trust: the record is one the reader would take from any source this minute. IPNS gives a record an end for this very use.

## Consequences

- Until its record ends, a site opened with nobody to ask may be older than the one its publisher has put out since.
- The keys a person opened are kept with their records, at most the last 256, as their sequences already are; a Clear drops both.
- A `.eth` name is not opened this way: its pointer is proved at each load.

## Settled by

Whether a kept record should open a site at once while there is a network is the owner's to say.
