import { spawnSync } from "node:child_process";

const PHONE_OR_TABLET = /iPhone|iPad/u;
const IPAD = /ipad/iu;
const DUO = /duo/iu;

export type Simulator = { readonly kind: "duo" | "ipad" | "iphone"; readonly name: string; readonly udid: string };

const simulatorKind = (name: string): Simulator["kind"] => {
	if (DUO.test(name)) {
		return "duo";
	}
	return IPAD.test(name) ? "ipad" : "iphone";
};

/** Booted iPhone, iPhone Duo and iPad simulators, as reported by `xcrun simctl`. */
export const bootedSimulators = (): Simulator[] => {
	const result = spawnSync("xcrun", ["simctl", "list", "devices", "booted", "-j"], { encoding: "utf-8" });
	if (result.status !== 0) {
		throw new Error(result.stderr || "Failed to run `xcrun simctl list devices booted`. Xcode must be installed.");
	}
	const groups = JSON.parse(result.stdout).devices as Record<string, { name: string; udid: string }[]>;
	return Object.values(groups)
		.flat()
		.filter((device) => PHONE_OR_TABLET.test(device.name))
		.map((device) => ({ ...device, kind: simulatorKind(device.name) }));
};
