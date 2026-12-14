/**
 * `pnpm brand`: draws every brand file from docs/brand/mark.svg. It writes docs/brand/logo.svg and lockup.svg, then finds each
 * `brand.config.json` in the repo and runs the targets it lists (favicons, shareCard, react, storybook, apiDocs, flutter,
 * flutterMark, composeMark).
 *
 * Usage: pnpm brand [--check] [--skip-flutter]
 *   --check         write nothing; fail if a generated text file differs from the file on disk (images are not compared)
 *   --skip-flutter  leave the Flutter icons and splash alone (they also need the Flutter SDK, so they are skipped without it)
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { findConsumers } from "./lib/brand/config.ts";
import { BRAND_DIR, readIdentity } from "./lib/brand/identity.ts";
import { buildLockup, lockupSvg, wordmarkSvg } from "./lib/brand/lockup.ts";
import { logoSvg } from "./lib/brand/mark.ts";
import {
	apiDocs as buildApiDocs,
	banner as buildBanner,
	composeMark as buildComposeMark,
	favicons as buildFavicons,
	flutterMark as buildFlutterMark,
	react as buildReact,
	shareCard as buildShareCard,
	storybook as buildStorybook,
} from "./lib/brand/targets.ts";
import type { Output } from "./lib/brand/types.ts";
import { REPO_ROOT } from "./lib/context.ts";

const args = new Set(process.argv.slice(2));
const check = args.has("--check");
const identity = readIdentity(REPO_ROOT);
const lockup = buildLockup(identity);
const flutterConfigs: string[] = [];
const jobs = findConsumers(REPO_ROOT).flatMap(({ config, dir }) => {
	const ctx = { dir, identity, lockup, repoRoot: REPO_ROOT };
	const { apiDocs, banner, composeMark, favicons, flutter, flutterMark, react, shareCard, storybook } = config.targets;
	if (flutter) {
		flutterConfigs.push(path.join(dir, flutter.config));
	}
	return [
		apiDocs && buildApiDocs(ctx, apiDocs),
		banner && buildBanner(ctx, banner),
		composeMark && buildComposeMark(ctx, composeMark),
		favicons && buildFavicons(ctx, favicons),
		flutterMark && buildFlutterMark(ctx, flutterMark),
		react && buildReact(ctx, react),
		shareCard && buildShareCard(ctx, shareCard),
		storybook && buildStorybook(ctx, storybook),
	].filter((job): job is NonNullable<typeof job> => Boolean(job));
});
const outputs: Output[] = [
	{ data: logoSvg(identity.mark, identity.light), file: path.join(REPO_ROOT, BRAND_DIR, "logo.svg") },
	{ data: lockupSvg(identity, lockup), file: path.join(REPO_ROOT, BRAND_DIR, "lockup.svg") },
	{ data: wordmarkSvg(identity, lockup), file: path.join(REPO_ROOT, BRAND_DIR, "wordmark.svg") },
	...(await Promise.all(jobs)).flat(),
];

const rel = (file: string): string => path.relative(REPO_ROOT, file);
const isText = (data: Buffer | string): data is string => typeof data === "string";

if (check) {
	const stale = outputs.filter(
		({ data, file }) => isText(data) && (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== data)
	);
	for (const { file } of stale) {
		console.error(`out of date: ${rel(file)}`);
	}
	if (stale.length > 0) {
		console.error("Run `pnpm brand` and review the changes.");
		process.exit(1);
	}
	console.log(`brand: ${outputs.length} files checked, the text files match mark.svg`);
	process.exit(0);
}

for (const { data, file } of outputs) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, data);
	console.log(`wrote ${rel(file)}`);
}

const flutterAvailable = spawnSync("flutter", ["--version"], { stdio: "ignore" }).status === 0;
const generator = path.join(REPO_ROOT, "tools/image-gen-tools/flutter/generate-brand-icons.mjs");
for (const config of args.has("--skip-flutter") ? [] : flutterConfigs) {
	const result = spawnSync("node", [generator, "--config", config, ...(flutterAvailable ? [] : ["--skip-flutter"])], {
		cwd: REPO_ROOT,
		stdio: "inherit",
	});
	if (result.status !== 0) {
		throw new Error(`The Flutter icon generator failed for ${rel(config)}.`);
	}
}
