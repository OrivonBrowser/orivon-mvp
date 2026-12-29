# ADR-0279: The shell's wiring follows its first window

- **Status:** accepted
- **Date:** 2026-12-22
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision
A step that runs before the first window registers a listener or channel, publishes something a host reads, or is part of what the window
draws. Everything else runs after the window shows, as named steps, one to a turn of the event loop, and web pages wait for the last of
them through a bounded hold on the web gate (`src/main/startup/after-window.ts`). The channel of Orivon's own pages is registered before
the window, its table of domains after it, and a call made in between waits and is checked then.

## Context
The main process's thread is also Chromium's UI thread, so work between the services and the first window, and work in the turn right
after the window is made, both delay what the person sees. Building the table of domains and putting back the extensions' rows are the
largest pieces of that stretch that no first frame needs.

## Alternatives considered
- **Run the work right after the window is made, in the same turn.** The window's page cannot start loading, nor be served, until the turn
  returns.
- **Run it after the start has ended (`after-start.ts`, three seconds later).** A page of Orivon's own may speak and a website may load
  much sooner.
- **Register the channel after the window.** A page that spoke before it would get an error rather than wait.
- **Defer only the costly constructors of the table.** The cost is spread over the table, so there is no short list to move.

## Reasoning
Only work whose result is read later moves, and what reads it waits, so the order a page or a website can observe is kept.

## Consequences
A new piece of start-up wiring is placed by the rule above. A step that hangs delays web pages by the hold's bound, and the start's
log names a slow one.

## Reversibility
- **Cost to reverse:** cheap
- **What would make us revisit:** a reader of a step's result that runs before web pages load and cannot wait.
