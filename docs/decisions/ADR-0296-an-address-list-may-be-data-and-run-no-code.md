# ADR-0296: An Address list may be data and run no code

- **Status:** proposed
- **Date:** 2026-12-22
- **Type:** architecture
- **Decided by:** AI recommendation, owner to confirm

## Context

A hosted Address list is a whole renderer process that answers one constant, its path template, to `ADDRESS_LIST_0_1.describe`.

## Decision

An `address-list` declaration may be `hosting: 'data'` and name its `paths`. The browser reads them from the accepted declaration and
starts nothing. Each path passes the checks an answer passes, at install and when the wallet reads it, and is pinned in the record.
An update that moves a hosted list to `data` is not a widening: it runs less.

## Consequences

The path a person's address comes from is part of the declaration, so it is in the declaration's hash. A changed path is applied by a
reload without a question, as a hosted list that answers another path is after its update; at a look nobody pressed the person is asked
first, with the coins named. The wallet refuses a path other than the pinned one until then. A list that computes its path still declares a page.
