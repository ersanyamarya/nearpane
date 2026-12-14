import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { Device, Tone } from "./config.ts";
import type { Context } from "./context.ts";

/** Where the capture of a screen lives: dist/<app>/captures/<device>/[dark/]<screen>.png. */
export const captureFile = (ctx: Context, device: Device, capture: string, tone: Tone): string =>
	path.join(ctx.captureDir(device, tone), `${capture}.png`);

/** Both themes of each capture, or one clear error listing what `capture` has not produced yet. */
export const requireCaptures = (ctx: Context, device: Device, captures: readonly string[]): void => {
	const missing = captures
		.flatMap((capture) => [captureFile(ctx, device, capture, "light"), captureFile(ctx, device, capture, "dark")])
		.filter((file) => !fs.existsSync(file));
	if (missing.length > 0) {
		const list = missing.map((file) => `  - ${path.relative(ctx.dist, file)}`).join("\n");
		throw new Error(
			`Missing ${missing.length} capture(s) for ${device}:\n${list}\nRun \`pnpm nx run image-gen-tools:capture\` first.`
		);
	}
};

export const dataUri = (file: string, mime = "image/png"): string =>
	`data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;

/** Height over width of a capture: sizes the device frames, the callout and the Mac window crops. */
export const imageAspect = async (file: string): Promise<number> => {
	const { height, width } = await sharp(file).metadata();
	if (!(height && width)) {
		throw new Error(`Cannot read the size of ${file}.`);
	}
	return height / width;
};
