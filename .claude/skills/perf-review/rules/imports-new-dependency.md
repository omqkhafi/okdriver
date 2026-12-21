# A new dependency is checked against e18e module-replacements

**Category:** Recommended

**Evidence:** AGENTS.md hard rule: zero runtime dependencies. A devDependency is still a cost for CI install and review.

## Bad

```json
{ "dependencies": { "left-pad": "^1.0.0" } }
```

## Good

Use the platform (`String.prototype.padStart`) or write the dozen lines. For a devDependency, look the package up in the e18e module-replacements list first.

## How to measure

Runtime dependency count (PERF.md tracked number) and, for a devDependency, install size from `bun install --frozen-lockfile`.

## Source

<https://github.com/es-tooling/module-replacements>
