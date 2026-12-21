# Avoiding array chaining (not universal)

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect. Applies only inside a listed hot path with a measured difference.

## Bad

Replacing every `.map().filter()` with a loop.

## Good

Keep the chain. Inside a measured hot path, try one pass and keep it only if it wins by more than the noise and stays readable.

## How to measure

Paired mitata comparison plus bytes allocated per call.

## Source

<https://github.com/evanwashere/mitata>
