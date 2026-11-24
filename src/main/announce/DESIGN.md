# Announcing: the decisions behind the map

The README says what is here and in what order; this page keeps the reasons that a change to them has to weigh.

## A node that cannot punch

A node that says punching cannot work (`symmetric-nat` or `no-public-relay`), whether the watch or a read of `published` hears it, is started again to listen on its
port (`ReachSource.punchFailed`, answered by the publish port, once per run). The watch then waits for the node to run again (`settled` says false until it has) and
reads it as any listening node: reached, it says nothing; still not, it shows the notice of the word the node said, now with the steps that need a port it listens
on, after the relay: the router, a relay, the TCP port by hand, IPv6, a pinning service. The router's own two readings of a node that listens on a port nothing
forwards (`no-port-mapping`, `router-not-public`) are not told again after it.

## The list before the first yes

A node is started to publish only after the person's first yes, so until then it advertises no `provide` and has nothing announced and no keys. `published()` answers
that state from what the caller keeps (every folder held here, announced nowhere) and counts it `idle`; it does not ask the node for keys. The leniency is the announcer's
alone: the host's `provided` keeps failing in that state, because a withdrawal and a Delete read a failure as "cannot say what is announced" and must never read it as "nothing
is". The announcer tells the state by the host's reason (`lacksWords('provide')` in `keep-words.ts`), which is data and so crosses the host's process boundary where a marker on an
error would not. A node that does not answer, or does not run, is still `unavailable`, in the words of why.
