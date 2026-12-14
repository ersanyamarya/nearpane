/** The favicon, the .ico and the touch icon: the mark centred on the dark ground, drawn from docs/brand/mark.svg. */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { MarkColors } from "./mark.ts";
import { markBody, markViewBox, recolor } from "./mark.ts";
import type { Output } from "./types.ts";

const ICO_SIZES = [16, 32, 48] as const;
const APPLE_SIZE = 180;
/** The tile's grid, its corner radius, and the share of it the mark's square fills. */
const TILE = 96;
const TILE_RADIUS = 20;
const MARK_SHARE = 0.64;

export type FaviconColors = MarkColors & { readonly background: string };

/** The mark centred on a square ground, 96 units wide. `radius` rounds the corners (0 for iOS, which rounds its own). */
const tileSvg = (mark: string, colors: FaviconColors, title: string, radius: number): string => {
	const size = TILE * MARK_SHARE;
	const offset = (TILE - size) / 2;
	return `<svg aria-label="${title}" role="img" viewBox="0 0 ${TILE} ${TILE}" xmlns="http://www.w3.org/2000/svg"><title>${title}</title><rect fill="${colors.background}" height="${TILE}" rx="${radius}" width="${TILE}"/><svg aria-hidden="true" height="${size}" viewBox="${markViewBox(mark)}" width="${size}" x="${offset}" y="${offset}">${markBody(recolor(mark, colors))}</svg></svg>\n`;
};

const tilePng = async (svg: string, size: number): Promise<Buffer> =>
	await sharp(Buffer.from(svg), { density: (size / TILE) * 72 * 4 })
		.resize(size, size)
		.png()
		.toBuffer();

/** An ICO file holding PNG frames, which every current browser reads. */
const buildIco = (frames: readonly { data: Buffer; size: number }[]): Buffer => {
	const header = Buffer.alloc(6);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(frames.length, 4);
	let offset = 6 + frames.length * 16;
	const entries = frames.map(({ data, size }) => {
		const entry = Buffer.alloc(16);
		entry.writeUInt8(size, 0);
		entry.writeUInt8(size, 1);
		entry.writeUInt16LE(1, 4);
		entry.writeUInt16LE(32, 6);
		entry.writeUInt32LE(data.length, 8);
		entry.writeUInt32LE(offset, 12);
		offset += data.length;
		return entry;
	});
	return Buffer.concat([header, ...entries, ...frames.map((frame) => frame.data)]);
};

/** favicon.svg, favicon.ico and apple-touch-icon.png for `outDir`. */
export const faviconOutputs = async (args: {
	readonly colors: FaviconColors;
	readonly mark: string;
	readonly outDir: string;
	readonly title: string;
}): Promise<readonly Output[]> => {
	const { colors, mark, outDir, title } = args;
	const rounded = tileSvg(mark, colors, title, TILE_RADIUS);
	const square = tileSvg(mark, colors, title, 0);
	return [
		{ data: rounded, file: path.join(outDir, "favicon.svg") },
		{
			data: buildIco(await Promise.all(ICO_SIZES.map(async (size) => ({ data: await tilePng(rounded, size), size })))),
			file: path.join(outDir, "favicon.ico"),
		},
		{ data: await tilePng(square, APPLE_SIZE), file: path.join(outDir, "apple-touch-icon.png") },
	];
};

/** The same files, written (used by the `website` command). */
export const writeFavicons = async (args: Parameters<typeof faviconOutputs>[0]): Promise<void> => {
	fs.mkdirSync(args.outDir, { recursive: true });
	for (const { data, file } of await faviconOutputs(args)) {
		fs.writeFileSync(file, data);
	}
};
