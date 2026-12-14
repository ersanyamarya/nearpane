import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

export type HelpSpec = {
	readonly description: string;
	readonly options?: readonly { readonly description: string; readonly flag: string }[];
	readonly usage: string;
};

const APP_OPTION = {
	description: "App folder under apps/. Optional when exactly one app has an image-gen.config.json.",
	flag: "--app=<name>",
};

/** Prints `spec` and exits when `--help` or `-h` is passed. */
const printHelp = (spec: HelpSpec): void => {
	const lines = [spec.description, "", `Usage: ${spec.usage}`, "", "Options:"];
	for (const option of [APP_OPTION, ...(spec.options ?? []), { description: "Show this help message.", flag: "--help, -h" }]) {
		lines.push(`  ${option.flag.padEnd(22)}${option.description}`);
	}
	console.log(lines.join("\n"));
};

/** The `--app` value and the positional arguments of a generator. Prints the help and exits for `--help`. */
export const parseCli = (spec: HelpSpec): { readonly app: string | undefined; readonly positionals: readonly string[] } => {
	const { positionals, values } = parseArgs({
		allowPositionals: true,
		options: { app: { type: "string" }, help: { short: "h", type: "boolean" } },
	});
	if (values.help) {
		printHelp(spec);
		process.exit(0);
	}
	return { app: values.app, positionals };
};

/** The apps that have an image-gen.config.json, for choosing the default when `--app` is not given. */
export const appsWithConfig = (appsDir: string): string[] =>
	fs.existsSync(appsDir)
		? fs.readdirSync(appsDir).filter((name) => fs.existsSync(path.join(appsDir, name, "image-gen.config.json")))
		: [];
