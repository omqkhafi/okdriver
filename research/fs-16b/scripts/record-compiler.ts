// Records which TypeScript releases exist (npm registry) and which one the repo pins and runs.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO, ROOT, tscSha, tscVersion } from "./lib.ts";
const reg: any = await (await fetch("https://registry.npmjs.org/typescript")).json();
const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
const stable = Object.keys(reg.versions).filter((v) => !v.includes("-")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
const out = { queriedAt: new Date().toISOString(), repoPin: pkg.devDependencies.typescript, installed: await tscVersion(), binarySha256: tscSha(), distTags: reg["dist-tags"], newestStable: stable, newestStablePublished: reg.time[stable!], sameAsInstalled: stable === (await tscVersion()).replace("Version ", ""), preReleases: { beta: reg["dist-tags"].beta, next: reg["dist-tags"].next, rc: reg["dist-tags"].rc } };
writeFileSync(join(ROOT, "results/compiler.json"), JSON.stringify(out, null, 1) + "\n"); console.log(out);
