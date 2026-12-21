# Run publint when package.json changes

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

An `exports` entry points at a file the tarball does not contain.

## Good

`bunx publint` on the packed tarball reports no errors.

## How to measure

`bun pm pack --filename <dir>/okdriver.tgz && bunx publint <dir>/okdriver.tgz`. Paste the findings in the PR.

## Source

<https://publint.dev>
