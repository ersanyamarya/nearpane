/**
 * Everything a generator needs about one app: its folder, its validated config, the brand read from the design tokens
 * and the output folders. Every generator starts from `createContext`, so nothing else hardcodes an app name, a colour,
 * a route or a path.
 */
import path from "node:path";
import { appsWithConfig } from "./cli.ts";
import type { Config, Device, Tone } from "./config.ts";
import { loadConfig } from "./config.ts";
import type { Brand } from "./tokens.ts";
import { loadBrand } from "./tokens.ts";

/** The tool's own folder: tools/image-gen-tools. */
const TOOL_DIR = path.resolve(import.meta.dirname, "..");
export const REPO_ROOT = path.resolve(TOOL_DIR, "..", "..");

export type Context = {
	readonly app: string;
	readonly appFile: (relative: string) => string;
	readonly appRoot: string;
	readonly brand: Brand;
	readonly captures: string;
	/** Where the captures of `device` live: dist/<app>/captures/<device>/ (`dark/` inside for the dark theme). */
	readonly captureDir: (device: Device, tone: Tone) => string;
	readonly config: Config;
	readonly dist: string;
};

/** The app is `--app`, or the only one under apps/ that has an image-gen.config.json. */
const resolveApp = (requested: string | undefined): string => {
	if (requested) {
		return requested;
	}
	const found = appsWithConfig(path.join(REPO_ROOT, "apps"));
	const [only] = found;
	if (found.length !== 1 || !only) {
		throw new Error(
			found.length === 0
				? "No apps/*/image-gen.config.json found."
				: `Several apps have an image-gen.config.json (${found.join(", ")}). Pass --app=<name>.`
		);
	}
	return only;
};

export const createContext = (requested: string | undefined): Context => {
	const app = resolveApp(requested);
	const appRoot = path.join(REPO_ROOT, "apps", app);
	const config = loadConfig(appRoot);
	const dist = path.join(REPO_ROOT, "dist", app);
	const captures = path.join(dist, "captures");
	return {
		app,
		appFile: (relative) => path.join(appRoot, relative),
		appRoot,
		brand: loadBrand(REPO_ROOT, config.brand),
		captureDir: (device, tone) => (tone === "dark" ? path.join(captures, device, "dark") : path.join(captures, device)),
		captures,
		config,
		dist,
	};
};
