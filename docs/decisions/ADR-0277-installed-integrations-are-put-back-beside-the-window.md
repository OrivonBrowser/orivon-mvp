# ADR-0277: installed integrations are put back beside the first window

- **Status:** accepted
- **Date:** 2026-12-22
- **Type:** architecture
- **Decided by:** owner for the goal, a first window in about a second; AI recommendation for the shape

## Decision
The first window waits for none of what a start puts back of the installed integrations: their files settled (up to eight sites at a time), their standards defined, the rules of this version held to them, their principals registered. What reads any of it waits:

- the start of a host, without a bound, and it is refused when putting back failed;
- web pages, at most 20 seconds (provisional), through `holdWebContent`;
- the Settings domains `integrations` and `packageGui`;
- every install, removal and update, which queue behind it, and the first pass over the packages the build carries.

Files no record names are removed after the window is shown.

## Context
On a profile with tens of integrations this work cost several hundred milliseconds before the first window, which shows none of it.

## Alternatives considered
- Keep it before the window: nothing needs a wait of its own, and the window's delay grows with the profile.
- Bound a host's wait as web pages' is: a host that started at the bound would run with none of its grants, or run before a rule of this version stopped it.

## Reasoning
Everything that acts on an installed integration passes through a host, a web page, an install or two Settings domains, so four waits cover it, and only the one that could run code without its grants has no bound.

What reads the registry, the standards or the broker's registrations without waiting is safe because it takes nothing from what it does not find:

- the watch that forgets an Account's approved USB devices when its grant ends judges nothing of a principal the broker has not registered, so a change made before the put back erases nothing;
- the providers of hosted integrations may be made before the standards they provide are defined, and are made again at every standard installed or removed;
- the watch that closes the panel of an Account whose device or camera grant is revoked reads what is held again when the put back ends.

## Consequences
In the first moments of a start the window is up while Settings > Integrations has not drawn its lists. The rules of this version are held to every integration in one synchronous step on the main thread, now beside the window's painting. A put-back that never ends leaves no integration's host running.

## Reversibility
- **Cost to reverse:** cheap
- **What would make us revisit:** a surface that acts on an installed integration without passing any of the four waits.
