# ADR-0299: the graphics process of a two-card Wayland computer is started by the browser

- **Status:** proposed
- **Date:** 2026-12-29
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision
On a Wayland session of a Linux computer with an Intel and an NVIDIA card, Orivon sets `no-zygote` and the Vulkan
loader's driver variables from the first line of `boot()` until `ready`, so that the graphics process alone is started
by the browser, with a Vulkan loader that sees the drawing card's driver only. Both are removed before any window.

## Context
Such a computer gives pages no working WebGPU while both cards' drivers are in sight
([`src/main/graphics/README.md`](../../src/main/graphics/README.md), section Two graphics cards under Wayland). The
loader reads its variables from the graphics process's environment, which comes from the zygote and is fixed before
the main script runs.

## Alternatives considered
- **Start Orivon again with the variables set.** A second start of the whole browser, with a loop marker and the
  variables to be kept from every program Orivon opens. Lost: the same effect needs neither.
- **`--gpu-launcher`.** The zygote forks the graphics process without running the wrapper: measured to do nothing.
- **A launcher script in each package.** One per package format, none for a run from source, and the variables reach
  every process the browser starts.
- **The Vulkan loader's settings file or a layer.** Read from the person's home by every program on the computer.

## Reasoning
The graphics process is forked from the zygote that applies no sandbox, so starting it directly removes nothing from
it. Pages' processes start after `ready`, from the sandboxing zygote. The cost is a dependence on Chromium starting
the graphics process before `ready`; a report says when it did not, and the run is then as it was without this.
