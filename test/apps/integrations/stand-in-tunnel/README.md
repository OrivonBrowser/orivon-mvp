# Stand-in tunnel

A tunnel integration that carries nothing itself: its page hands every stream and datagram channel to a control server in the
spec's own process. [`../../../support/stand-in-tunnel.ts`](../../../support/stand-in-tunnel.ts) builds its manifest, serves it in place of
the build's tunnel package, and says what a spec can make go wrong. `files/` holds the page and its script; `__CONTROL__` in the
script is filled with the server's address.
