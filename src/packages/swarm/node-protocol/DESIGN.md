# Design notes: the Swarm node

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**Ready means eight peers.** The node reports `listening` once its API answers and `ready` once `/peers`
(or `/topology`, or the `peer_set_size` its log prints when the API has no count) shows `READY_PEERS`
connected peers.
