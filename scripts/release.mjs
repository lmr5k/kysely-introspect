#!/usr/bin/env node
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [bump = "patch"] = process.argv.slice(2);

const run = (cmd) => execSync(cmd, { stdio: "inherit" });
const capture = (cmd) => execSync(cmd).toString().trim();

if (capture("git status --porcelain")) {
  console.error("Working tree is not clean. Commit or stash changes first.");
  process.exit(1);
}

const currentBranch = capture("git rev-parse --abbrev-ref HEAD");
if (currentBranch !== "main") {
  console.error(
    `Releases must be cut from main (currently on ${currentBranch}).`,
  );
  process.exit(1);
}

run(`npm version --no-git-tag-version ${bump}`);

const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const tag = `v${version}`;

run(`git commit -am "release: ${tag}"`);
run(`git tag -a ${tag} -m "release ${tag}"`);

console.log(`\nCreated tag ${tag}.`);
console.log("Push with:  git push --follow-tags");
