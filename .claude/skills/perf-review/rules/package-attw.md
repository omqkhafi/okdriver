# Run attw when package.json changes

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

Types resolve under `node16` for ESM but not for CJS, and nobody checked.

## Good

`bunx @arethetypeswrong/cli` on the tarball shows green for every resolution mode the package supports.

## How to measure

`bun pm pack --filename <dir>/okdriver.tgz && bunx @arethetypeswrong/cli <dir>/okdriver.tgz`.

## Source

<https://arethetypeswrong.github.io>
