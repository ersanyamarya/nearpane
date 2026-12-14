/**
 * Turns the device photos in assets/source/ into the overlays `lib/device-frame.ts` draws:
 *
 * - assets/<name>.png          the device with its screen made transparent (the screenshot is drawn behind it)
 * - assets/<name>-screen.png   a mask, opaque where the screen is, so the screenshot follows the rounded corners
 * - assets/devices.json        each overlay's size and screen box in its own pixels
 *
 * The screen is a flood fill from a seed point (in the trimmed photo's pixels) over the pixels matching `screen` (a
 * colour, or `"clear"` for transparent ones). The other `Device` options handle what a photo does not give us, see
 * their comments. The photos live in the stack only; a project synced from it gets the finished overlays.
 *
 * Usage: pnpm nx run image-gen-tools:cut-devices [-- name...]   (no names: every device)
 */
import fs from "node:fs";
import type { OverlayOptions, Sharp } from "sharp";
import sharp from "sharp";

type Rgb = readonly [number, number, number];
type Circle = { readonly r: number; readonly x: number; readonly y: number };
type Fill = { readonly seed: readonly [number, number]; readonly screen: Rgb | "clear"; readonly tolerance?: number };
type Box = readonly [x0: number, y0: number, x1: number, y1: number];
type Device = {
	/** A black camera disc drawn into the screen, under whatever lens the photo has (so a bright screen cannot hide it). */
	readonly camera?: Circle;
	/** Grow the screen into the light antialiased fringe the colour match leaves around it (a light screen on a black bezel). */
	readonly defringe?: boolean;
	/** Clear everything right of this column first (the iPad photo's Apple Pencil). */
	readonly erase?: { readonly fromX: number };
	/** More regions to fill into the screen; the first is the iPhone's square island, redrawn as a pill when `pill` is set. */
	readonly extra?: readonly Fill[];
	/** Circles the screen fill must not enter, so a dark camera ring stays opaque. */
	readonly keep?: readonly Circle[];
	readonly pill?: boolean;
	readonly screenFill: Fill;
};

const assets = new URL("./assets/", import.meta.url);

const DEVICES: Record<string, Device> = {
	"duo-closed": {
		camera: { r: 36, x: 865, y: 130 },
		keep: [{ r: 22, x: 865, y: 130 }],
		screenFill: { screen: [3, 3, 3], seed: [500, 700], tolerance: 10 },
	},
	"duo-open": { screenFill: { screen: [0, 0, 0], seed: [960, 700], tolerance: 10 } },
	ipad: { erase: { fromX: 1497 }, screenFill: { screen: "clear", seed: [700, 900] } },
	iphone: {
		defringe: true,
		extra: [{ screen: [0, 0, 0], seed: [450, 105], tolerance: 6 }],
		pill: true,
		screenFill: { screen: [217, 217, 217], seed: [440, 900], tolerance: 6 },
	},
};

type Image = { readonly data: Buffer; readonly height: number; readonly width: number };

const png = (image: Image, channels: 4 = 4): Sharp =>
	sharp(image.data, { raw: { channels, height: image.height, width: image.width } });

/** The photo with `erase` applied, trimmed of its transparent margin, as raw RGBA. */
const load = async (name: string, device: Device): Promise<Image> => {
	const file = new URL(`source/${name}.webp`, assets).pathname;
	if (!fs.existsSync(file)) {
		throw new Error(`No photo at assets/source/${name}.webp: the photos live in the stack, run this there.`);
	}
	const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	for (let y = 0; device.erase && y < info.height; y += 1) {
		for (let x = device.erase.fromX; x < info.width; x += 1) {
			data[(y * info.width + x) * 4 + 3] = 0;
		}
	}
	const trimmed = await png({ data, ...info })
		.trim({ threshold: 1 })
		.raw()
		.toBuffer({ resolveWithObject: true });
	return { data: trimmed.data, height: trimmed.info.height, width: trimmed.info.width };
};

/** Marks (in `mask`) the pixels connected to the seed that match the fill; returns their bounding box. */
const flood = (image: Image, fill: Fill, mask: Uint8Array, keep: readonly Circle[] = []): Box => {
	const { data, height, width } = image;
	const tolerance = fill.tolerance ?? 8;
	const matches = (p: number): boolean => {
		const [px, py] = [p % width, Math.floor(p / width)];
		if (keep.some((c) => (px - c.x) ** 2 + (py - c.y) ** 2 <= c.r ** 2)) {
			return false;
		}
		const alpha = data[p * 4 + 3] ?? 0;
		if (fill.screen === "clear") {
			return alpha <= tolerance;
		}
		const colour = fill.screen;
		return alpha > 200 && colour.every((v, c) => Math.abs((data[p * 4 + c] ?? 0) - v) <= tolerance);
	};
	const stack = [fill.seed[1] * width + fill.seed[0]];
	if (!matches(stack[0] as number)) {
		throw new Error(`Seed ${fill.seed.join(",")} does not match the screen colour.`);
	}
	let [x0, y0, x1, y1] = [width, height, 0, 0];
	while (stack.length > 0) {
		const p = stack.pop() as number;
		if (mask[p] || !matches(p)) {
			continue;
		}
		mask[p] = 1;
		const x = p % width;
		const y = (p - x) / width;
		[x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
		if (x > 0) {
			stack.push(p - 1);
		}
		if (x < width - 1) {
			stack.push(p + 1);
		}
		if (y > 0) {
			stack.push(p - width);
		}
		if (y < height - 1) {
			stack.push(p + width);
		}
	}
	return [x0, y0, x1, y1];
};

/** Fills a rectangle (plus `pad`) into the mask. */
const fillBox = (mask: Uint8Array, width: number, [x0, y0, x1, y1]: Box, pad: number): void => {
	for (let y = y0 - pad; y <= y1 + pad; y += 1) {
		for (let x = x0 - pad; x <= x1 + pad; x += 1) {
			mask[y * width + x] = 1;
		}
	}
};

/** Three one-pixel passes: a pixel next to the screen that is lighter than the black bezel is fringe. */
const defringe = (image: Image, mask: Uint8Array): void => {
	const { data, height, width } = image;
	for (let pass = 0; pass < 3; pass += 1) {
		const grow: number[] = [];
		for (let p = width; p < width * (height - 1); p += 1) {
			const x = p % width;
			const touches = (x > 0 && mask[p - 1]) || (x < width - 1 && mask[p + 1]) || mask[p - width] || mask[p + width];
			const light = Math.max(data[p * 4] ?? 0, data[p * 4 + 1] ?? 0, data[p * 4 + 2] ?? 0) > 40;
			if (!mask[p] && touches && light && (data[p * 4 + 3] ?? 0) > 0) {
				grow.push(p);
			}
		}
		for (const p of grow) {
			mask[p] = 1;
		}
	}
};

/** Takes a disc out of the mask: the camera is part of the frame, so the screenshot must not show inside it. */
const clearDisc = (mask: Uint8Array, width: number, { r, x, y }: Circle): void => {
	for (let py = y - r; py <= y + r; py += 1) {
		for (let px = x - r; px <= x + r; px += 1) {
			if ((px - x) ** 2 + (py - y) ** 2 <= (r + 1) ** 2) {
				mask[py * width + px] = 0;
			}
		}
	}
};

const svgLayer = (svg: string, left: number, top: number): OverlayOptions => ({ input: Buffer.from(svg), left, top });

/**
 * The screen mask, grown 2 px so the screenshot reaches under the frame's antialiased edge (no halo of page background)
 * and feathered a little.
 */
const maskFile = async (image: Image, mask: Uint8Array, file: string): Promise<void> => {
	const { height, width } = image;
	const opaque = Buffer.alloc(width * height * 4);
	for (let p = 0; p < width * height; p += 1) {
		opaque[p * 4 + 3] = mask[p] ? 255 : 0;
	}
	const alpha = await png({ data: opaque, height, width }).extractChannel(3).blur(2).threshold(8).blur(0.7).raw().toBuffer();
	const soft = Buffer.alloc(width * height * 4);
	for (let p = 0; p < width * height; p += 1) {
		soft[p * 4 + 3] = alpha[p] ?? 0;
	}
	await png({ data: soft, height, width }).png({ compressionLevel: 9 }).toFile(file);
};

const cut = async (name: string, device: Device): Promise<{ h: number; hole: object; w: number }> => {
	const image = await load(name, device);
	const { data, height, width } = image;
	const mask = new Uint8Array(width * height);
	const [x0, y0, x1, y1] = flood(image, device.screenFill, mask, device.keep);
	// The island's square edge is antialiased into a grey outline the fill misses: clear a margin around it too.
	const [island] = (device.extra ?? []).map((fill) => {
		const box = flood(image, fill, mask);
		fillBox(mask, width, box, 5);
		return box;
	});
	if (device.defringe) {
		defringe(image, mask);
	}
	for (let p = 0; p < width * height; p += 1) {
		data[p * 4 + 3] = mask[p] ? 0 : (data[p * 4 + 3] ?? 0);
	}
	if (device.camera) {
		clearDisc(mask, width, device.camera);
	}
	await maskFile(image, mask, new URL(`${name}-screen.png`, assets).pathname);

	const under: OverlayOptions[] = [];
	if (device.camera) {
		const { r, x, y } = device.camera;
		const size = 2 * r + 4;
		under.push(
			svgLayer(
				`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="#06080A"/></svg>`,
				x - size / 2,
				y - size / 2
			)
		);
	}
	const over: OverlayOptions[] = [];
	if (device.pill && island) {
		const [px0, py0, px1, py1] = island;
		const [pw, ph] = [px1 - px0 + 1, py1 - py0 + 1];
		over.push(
			svgLayer(
				`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}"><rect width="${pw}" height="${ph}" rx="${ph / 2}" fill="#000"/></svg>`,
				px0,
				py0
			)
		);
	}
	await sharp({ create: { background: { alpha: 0, b: 0, g: 0, r: 0 }, channels: 4, height, width } })
		.composite([...under, { input: await png(image).png().toBuffer() }, ...over])
		.png({ compressionLevel: 9 })
		.toFile(new URL(`${name}.png`, assets).pathname);
	return { h: height, hole: { h: y1 - y0 + 1, w: x1 - x0 + 1, x: x0, y: y0 }, w: width };
};

const names = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const jsonPath = new URL("devices.json", assets).pathname;
const sizes: Record<string, unknown> = fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, "utf8")) : {};
for (const name of names.length > 0 ? names : Object.keys(DEVICES)) {
	const device = DEVICES[name];
	if (!device) {
		throw new Error(`Unknown device "${name}". Known: ${Object.keys(DEVICES).join(", ")}.`);
	}
	// biome-ignore lint/performance/noAwaitInLoops: a handful of images, one after another
	sizes[name] = await cut(name, device);
	console.log(`cut ${name}`, JSON.stringify(sizes[name]));
}
fs.writeFileSync(jsonPath, `${JSON.stringify(Object.fromEntries(Object.entries(sizes).sort()), null, "\t")}\n`);
