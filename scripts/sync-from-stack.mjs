import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, matchesGlob, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isHelpRequested, printHelp } from "./lib/help.mjs";

const HELP = {
	description: "Copy the gentlemans-stack kit paths listed in stack-sync.json into this project, rewriting the package scope.",
	options: [
		{ description: "Show this help message.", flag: "--help, -h" },
		{ description: "Exit non-zero when a kit file was hand-edited or is behind the stack; write nothing.", flag: "--check" },
		{ description: "List what would change; write nothing.", flag: "--dry-run" },
		{ description: "Overwrite or delete kit files even when they were hand-edited since the last sync.", flag: "--force" },
		{ description: "Path to the stack checkout (default: `stack` in stack-sync.json).", flag: "--stack <dir>" },
	],
	usage: "node scripts/sync-from-stack.mjs [--check | --dry-run] [--force] [--stack <dir>]",
};

const args = process.argv.slice(2);

if (isHelpRequested(args)) {
	printHelp(HELP);
	process.exit(0);
}

const check = args.includes("--check");
const dryRun = args.includes("--dry-run");
const force = args.includes("--force");
const stackArg = args.includes("--stack") ? args[args.indexOf("--stack") + 1] : undefined;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const configPath = join(root, "stack-sync.json");
const lockPath = join(root, "stack-sync.lock.json");

if (!existsSync(configPath)) {
	throw new Error(`No stack-sync.json in ${root}; this script runs in a project synced from the stack, not in the stack itself.`);
}

// { exclude: glob[], format: argv, paths: (string | { from, to })[], replace: { [stackText]: projectText }, stack: dir }
// `format` runs on every written file (files appended to argv), so synced files match the pre-commit formatter.
const config = JSON.parse(readFileSync(configPath, "utf8"));
const lock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, "utf8")) : { files: {} };
const stackRoot = resolve(root, stackArg ?? config.stack ?? "");
const hasStack = existsSync(join(stackRoot, "scripts/sync-from-stack.mjs"));

const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");
const readIfExists = (path) => (existsSync(path) ? readFileSync(path) : undefined);
// Longest key first, so "@nearpane/" wins over "gentlemans-stack".
const replacements = Object.entries(config.replace ?? {}).sort(([a], [b]) => b.length - a.length);

const rewrite = (buffer) => {
	if (buffer.includes(0)) {
		return buffer;
	}
	let text = buffer.toString("utf8");
	for (const [from, to] of replacements) {
		text = text.replaceAll(from, to);
	}
	return Buffer.from(text);
};

const isExcluded = (path) => (config.exclude ?? []).some((pattern) => matchesGlob(path, pattern));

// Tracked files only, so node_modules, dist and ignored output never travel.
const stackFilesUnder = (path) =>
	execFileSync("git", ["ls-files", "-z", "--", path], { cwd: stackRoot, encoding: "utf8" }).split("\0").filter(Boolean);

const expectedFiles = () => {
	const files = new Map();
	for (const entry of config.paths) {
		const { from, to } = typeof entry === "string" ? { from: entry, to: entry } : entry;
		const sources = stackFilesUnder(from);
		if (sources.length === 0) {
			throw new Error(`stack-sync.json path "${from}" matches no tracked file in ${stackRoot}.`);
		}
		for (const source of sources) {
			const target = to + source.slice(from.length);
			if (!isExcluded(target)) {
				files.set(target, rewrite(readFileSync(join(stackRoot, source))));
			}
		}
	}
	return files;
};

// A file is hand-edited when it differs from what the last sync left on disk.
const diskHash = (path) => sha(readIfExists(join(root, path)) ?? Buffer.alloc(0));
const handEdited = Object.entries(lock.files)
	.filter(([path, entry]) => diskHash(path) !== entry.written)
	.map(([path]) => path);

if (!hasStack) {
	if (!check) {
		throw new Error(`Stack checkout not found at ${stackRoot}; pass --stack <dir>.`);
	}
	console.log(`Stack not found at ${stackRoot}; checking for hand edits only.`);
	for (const path of handEdited) {
		console.log(`hand-edited  ${path}`);
	}
	process.exit(handEdited.length > 0 ? 1 : 0);
}

// The lock keeps the stack content (`source`) apart from the formatted file on disk (`written`): the scope rewrite
// changes line lengths, so the project's formatter may reflow a synced file and that must not count as a hand edit.
const expected = expectedFiles();
const changes = [];
for (const [path, content] of expected) {
	const entry = lock.files[path];
	const current = readIfExists(join(root, path));
	const upToDate = entry ? entry.source === sha(content) && !handEdited.includes(path) : current?.equals(content);
	if (!upToDate) {
		changes.push({ action: current ? "update" : "add", content, path });
	}
}
for (const path of Object.keys(lock.files)) {
	// An excluded file belongs to the project (for example a favicon `pnpm brand` draws from its own mark): never delete it.
	if (!(expected.has(path) || isExcluded(path)) && existsSync(join(root, path))) {
		changes.push({ action: "delete", path });
	}
}

const blocked = changes.filter((change) => handEdited.includes(change.path));

if (check || dryRun) {
	for (const change of changes) {
		console.log(`${change.action.padEnd(7)} ${change.path}${handEdited.includes(change.path) ? "  (hand-edited)" : ""}`);
	}
	console.log(changes.length === 0 ? "In sync with the stack." : `${changes.length} kit file(s) differ from the stack.`);
	process.exit(check && changes.length > 0 ? 1 : 0);
}

if (blocked.length > 0 && !force) {
	for (const change of blocked) {
		console.log(`hand-edited  ${change.path}`);
	}
	throw new Error(
		"Kit files above were edited in this project since the last sync. Move the change into the stack, or rerun with --force."
	);
}

for (const change of changes) {
	const target = join(root, change.path);
	if (change.action === "delete") {
		rmSync(target);
	} else {
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, change.content);
	}
	console.log(`${change.action.padEnd(7)} ${change.path}`);
}

const runFormatter = (paths) => {
	const [command, ...formatArgs] = config.format;
	try {
		execFileSync(command, [...formatArgs, ...paths], { cwd: root, stdio: "pipe" });
	} catch (error) {
		// Lint findings that remain also exit non-zero, and the files the formatter could fix are already written; say so anyway,
		// because a formatter that failed outright leaves unformatted files whose hashes then go into the lock.
		console.warn(
			`warning: formatter exited ${error.status ?? "abnormally"}; run \`pnpm run check\` and resync if it reports a synced file.`
		);
	}
};

const written = changes.filter((change) => change.action !== "delete").map((change) => change.path);
// Files already equal to the stack but not yet in the lock (a first sync) are formatted too, so the lock records the final form.
const adopted = [...expected.keys()].filter((path) => !(lock.files[path] || written.includes(path)));
const toFormat = [...written, ...adopted];
if (config.format && toFormat.length > 0) {
	runFormatter(toFormat);
}

const stackCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: stackRoot, encoding: "utf8" }).trim();
const files = Object.fromEntries(
	[...expected]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([path, content]) => [
			path,
			{ source: sha(content), written: written.includes(path) || !lock.files[path] ? diskHash(path) : lock.files[path].written },
		])
);
writeFileSync(lockPath, `${JSON.stringify({ files, stackCommit }, null, "\t")}\n`);
if (config.format) {
	runFormatter([lockPath]);
}
console.log(changes.length === 0 ? "Already in sync." : `${changes.length} kit file(s) synced from ${stackCommit.slice(0, 7)}.`);
