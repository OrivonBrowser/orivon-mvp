# `src/main/overlays/`: why it works this way

**An answer waits for the person to have seen what it answers.** A card with an Allow, a Share or a password ignores a
press for a moment after it is drawn, counted in main. A press inside the wait starts it over, and so does anything that
may leave the pointer over the card without the person having aimed there: a resize, or the window coming back in front
(`uncovered()`, told to each open overlay as `moved`).
