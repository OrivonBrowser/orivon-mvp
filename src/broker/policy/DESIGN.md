# Design notes: policy

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**`bind(0)` returns ranges, not a yes.** Port 0 asks the OS to pick, and a bare yes would let it
pick outside what the person read ("ports 6881-6889"). Returning the granted ranges means the
caller binds inside them by the shape of the result, as `ConnectAllowed.addresses` does for
connect. Provisional: A88.

**A datagram, a UDP bind and a TCP listener are held to the own-loopback-port rule a connection is.** A loopback `udp.send` grant never reaches a listener Orivon runs (the verifier's ports, a held node's, a route front's) nor a port an installed integration's declaration lists for its page, and a bind of a port held for another principal is refused, by `udpBind` and by `listen` and `listenSecure` alike, so a socket or a listener never takes the place of the one it was declared for (a listener that names no port is bound at a random port inside its ranges, so it is checked again at the port it got, and closed and refused when that port is held; a listener opened before its port was held is ended when the declaration that holds it arrives, `CreateBrokerOptions.heldPortsChanged`); a held port is refused in the words and with the code of a port the grant does not cover (`bindRefusal`, `../capabilities/net-bind-grant.ts`), so a refusal does not say which ports declarations hold; the rule is per datagram, as the send check is, and read live. Only a declaration's `tcp.listen` ranges are held: its UDP ranges are not. A node binds its UDP sockets through `orivon.net.udpBind` inside the ranges its declaration lists, typically the whole ephemeral range, and holding that range would refuse it to every other principal. The ports held for nodes are their HTTP API ports, and no held port is a UDP listener of Orivon's own.
