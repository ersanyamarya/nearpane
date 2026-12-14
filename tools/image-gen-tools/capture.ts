/**
 * Captures every configured screen of the app in light then dark, through a Flutter integration test run by
 * `flutter drive` (integration_test/capture_test.dart and test_driver/integration_test.dart, written by the mobile-app
 * generator). The tool passes the screen list as `--dart-define=CAPTURE_PLAN=<json>`, each entry
 * `{ action?, name, route, waitMs? }` straight from `capture.screens`, plus every `capture.dartDefines` entry, and the
 * output folder as the CAPTURE_DIR environment variable. The harness opens each route and writes <name>.png and
 * dark/<name>.png there.
 *
 * - Every booted iPhone, iPad and iPhone Duo simulator (one of each kind) -> dist/<app>/captures/iphone, ipad and duo. Flutter takes the
 *   screenshot itself, so there is no status bar. Simulators run one after another: they share one `build/` folder.
 * - This Mac -> dist/<app>/captures/macos. Flutter cannot screenshot on desktop, so the test is started with
 *   `--dart-define=CAPTURE_DESKTOP=true`, prints `CAPTURE_SHOT <name>` and holds still while this tool resizes the
 *   window to 1440x900 pt and grabs it with `screencapture`. Needs Screen Recording permission (and Accessibility for
 *   the resize) for the terminal, and the window must stay visible. The window is found by the Xcode product name
 *   (PRODUCT_NAME in macos/Runner/Configs/AppInfo.xcconfig).
 *
 * Usage: pnpm nx run image-gen-tools:capture [-- --app=<name>] [iphone ipad duo duo-closed macos]
 * With no device named it runs every device in `capture.devices`.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { parseCli } from "./lib/cli.ts";
import type { Device } from "./lib/config.ts";
import { DEVICES } from "./lib/config.ts";
import type { Context } from "./lib/context.ts";
import { createContext } from "./lib/context.ts";
import { captureWindow, resizeWindow, windowId } from "./lib/mac-window.ts";
import { bootedSimulators } from "./lib/simulator.ts";

const CAPTURE_SHOT = /CAPTURE_SHOT (?<name>\S+)/u;
const PRODUCT_NAME = /^PRODUCT_NAME\s*=\s*(?<name>.+)$/mu;

const { app, positionals } = parseCli({
	description: "Capture the app's screens in light and dark with flutter drive, on simulators and this Mac.",
	options: [
		{
			description: "Devices to capture: iphone, ipad, duo, duo-closed, macos. Default: every device in capture.devices.",
			flag: "[device...]",
		},
	],
	usage: "pnpm nx run image-gen-tools:capture [-- --app=<name>] [iphone ipad duo duo-closed macos]",
});
const ctx = createContext(app);

const requested = positionals.map((name) => {
	const device = DEVICES.find((candidate) => candidate === name);
	if (!device) {
		throw new Error(`Unknown device "${name}". Use ${DEVICES.join(", ")}.`);
	}
	return device;
});
for (const device of requested) {
	if (!ctx.config.capture.devices.includes(device)) {
		throw new Error(`"${device}" is not in capture.devices of apps/${ctx.app}/image-gen.config.json.`);
	}
}
const devices: readonly Device[] = requested.length > 0 ? requested : ctx.config.capture.devices;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const DRIVE = ["drive", "--driver=test_driver/integration_test.dart", "--target=integration_test/capture_test.dart"];

/** `--dart-define` arguments: the capture plan, then the app's own flags (such as DEMO=true). */
const defines = (extra: Readonly<Record<string, string>>): string[] =>
	Object.entries({ ...ctx.config.capture.dartDefines, CAPTURE_PLAN: JSON.stringify(ctx.config.capture.screens), ...extra }).map(
		([key, value]) => `--dart-define=${key}=${value}`
	);

const driveSimulator = (udid: string, outDir: string): boolean =>
	spawnSync("flutter", [...DRIVE, "-d", udid, ...defines({})], {
		cwd: ctx.appRoot,
		env: { ...process.env, CAPTURE_DIR: outDir },
		stdio: "inherit",
	}).status === 0;

/** The Mac app's process name, which is the window owner `screencapture` finds. */
const macProcessName = (context: Context): string => {
	const file = context.appFile("macos/Runner/Configs/AppInfo.xcconfig");
	const name = fs.existsSync(file) ? PRODUCT_NAME.exec(fs.readFileSync(file, "utf8"))?.[1]?.trim() : undefined;
	if (!name) {
		throw new Error(`No PRODUCT_NAME in apps/${context.app}/macos/Runner/Configs/AppInfo.xcconfig: add the macOS target first.`);
	}
	return name;
};

/** Runs the test on this Mac and screenshots the window whenever the test prints `CAPTURE_SHOT <name>`. */
const driveMac = (outDir: string): Promise<boolean> =>
	new Promise((resolve) => {
		const processName = macProcessName(ctx);
		const child = spawn("flutter", [...DRIVE, "-d", "macos", ...defines({ CAPTURE_DESKTOP: "true" })], {
			cwd: ctx.appRoot,
			env: { ...process.env, CAPTURE_DIR: outDir },
			stdio: ["ignore", "pipe", "inherit"],
		});
		let resized = false;
		// One grab at a time, in the order the test announced them.
		let queue: Promise<void> = Promise.resolve();

		const grab = async (name: string): Promise<void> => {
			const id = windowId(processName);
			if (id === undefined) {
				console.error(`  No "${processName}" window to capture for ${name}.`);
				return;
			}
			if (resized) {
				await sleep(400);
			} else {
				resized = true;
				resizeWindow(processName);
				await sleep(1200);
			}
			// The harness names a dark shot `dark/<screen>`, so the folder may not exist yet.
			const target = path.join(outDir, `${name}.png`);
			fs.mkdirSync(path.dirname(target), { recursive: true });
			const failure = captureWindow(windowId(processName) ?? id, target);
			console.log(failure === undefined ? `  wrote ${path.relative(ctx.dist, target)}` : `  failed ${name}: ${failure}`);
		};

		readline.createInterface({ input: child.stdout }).on("line", (line) => {
			console.log(line);
			const name = CAPTURE_SHOT.exec(line)?.[1];
			if (name) {
				queue = queue.then(() => grab(name));
			}
		});
		child.on("close", (code) => {
			queue.then(
				() => resolve(code === 0),
				() => resolve(false)
			);
		});
	});

const failures: string[] = [];

const booted = bootedSimulators();
/** Each simulator device and the kind of simulator it runs on. `duo-closed` is the Duo folded: the same simulator, its outer display. */
const SIMULATOR_DEVICES = [
	{ device: "iphone", kind: "iphone" },
	{ device: "ipad", kind: "ipad" },
	{ device: "duo", kind: "duo" },
	{ device: "duo-closed", kind: "duo" },
] as const;
for (const { device, kind } of SIMULATOR_DEVICES) {
	if (!devices.includes(device)) {
		continue;
	}
	const simulator = booted.find((candidate) => candidate.kind === kind);
	if (!simulator) {
		failures.push(`${device} (no booted simulator)`);
		continue;
	}
	const outDir = path.join(ctx.captures, device);
	console.log(`\n== ${simulator.name} (${simulator.udid}) -> ${path.relative(ctx.dist, outDir)}/`);
	if (!driveSimulator(simulator.udid, outDir)) {
		failures.push(simulator.name);
	}
}

if (devices.includes("macos")) {
	const outDir = path.join(ctx.captures, "macos");
	console.log(`\n== This Mac -> ${path.relative(ctx.dist, outDir)}/`);
	if (!(await driveMac(outDir))) {
		failures.push("macOS");
	}
}

if (failures.length > 0) {
	console.error(`\nCapture failed on: ${failures.join(", ")}`);
	process.exit(1);
}
console.log("\nDone. Run `pnpm nx run image-gen-tools:store` and `:website` to render from these captures.");
