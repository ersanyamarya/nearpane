/**
 * The horizontal lockup: the mark with the brand name beside it. The name is outlined from the token font into paths, so the
 * file looks the same where the font is not installed. The last word takes the accent colour. Written to docs/brand/lockup.svg.
 */
import fs from "node:fs";
import opentype from "opentype.js";
import type { Identity } from "./identity.ts";
import type { MarkColors } from "./mark.ts";
import { markBody, markViewBox, swapFills } from "./mark.ts";

const WHITESPACE = /\s+/u;
const HEIGHT = 64;
const FONT_SIZE = 30;
/** Puts the middle of the capitals on the middle of the mark. */
const BASELINE = 43;
/** The gap between the mark and the name, and the space after it. */
const GAP = 10;
const PAD_RIGHT = 2;

export type Lockup = {
	/** The mark's drawing scaled to the lockup's height, fills left as the placeholders. */
	readonly body: string;
	readonly height: number;
	readonly inkPath: string;
	/** The mark on its own, as drawn in mark.svg. */
	readonly markBody: string;
	readonly markViewBox: string;
	/** Where the name starts in the lockup's grid. */
	readonly nameX: number;
	readonly signalPath: string;
	readonly width: number;
};

const parseFont = (file: string) => {
	const data = fs.readFileSync(file);
	return opentype.parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
};

/**
 * Lays the text out glyph by glyph, with the font's kerning, and returns one path and where the text ends. opentype.js's own
 * text shaping fails on some fonts' lookup tables, and a plain run of Latin letters does not need it.
 */
const outline = (font: ReturnType<typeof parseFont>, text: string, startX: number): { d: string; end: number } => {
	const scale = FONT_SIZE / font.unitsPerEm;
	let x = startX;
	let previous: ReturnType<typeof font.charToGlyph> | undefined;
	const parts: string[] = [];
	for (const char of text) {
		const glyph = font.charToGlyph(char);
		x += previous ? font.getKerningValue(previous, glyph) * scale : 0;
		parts.push(glyph.getPath(x, BASELINE, FONT_SIZE).toPathData({ decimalPlaces: 2, flipY: false }));
		x += (glyph.advanceWidth ?? 0) * scale;
		previous = glyph;
	}
	return { d: parts.filter(Boolean).join(""), end: x };
};

export const buildLockup = (identity: Identity): Lockup => {
	const viewBox = markViewBox(identity.mark);
	const [x = 0, y = 0, width = 0, height = 0] = viewBox.split(WHITESPACE).map(Number);
	if (!width || width !== height) {
		throw new Error(`mark.svg must be a square with no padding, but its viewBox is "${viewBox}".`);
	}
	const font = parseFont(identity.fontFile);
	const words = identity.name.split(" ");
	const accentWord = identity.accentName ? (words.pop() ?? "") : "";
	const nameX = HEIGHT + GAP;
	const leadWords = words.length > 0 ? `${words.join(" ")} ` : "";
	const leadText = identity.accentName ? leadWords : identity.name;
	const lead = outline(font, leadText, nameX);
	const accent = outline(font, accentWord, lead.end);
	const body = markBody(identity.mark);
	return {
		body: `<g transform="scale(${HEIGHT / width}) translate(${-x} ${-y})">${body}</g>`,
		height: HEIGHT,
		inkPath: lead.d,
		markBody: body,
		markViewBox: viewBox,
		nameX,
		signalPath: accent.d,
		width: Math.ceil(accent.end + PAD_RIGHT),
	};
};

/** The fill rules of the optional roles a palette defines, one per line. */
const extraRules = (tone: Identity["light"], indent: string): string =>
	[
		tone.secondary && `${indent}.secondary { fill: ${tone.secondary}; }`,
		tone.tertiary && `${indent}.tertiary { fill: ${tone.tertiary}; }`,
	]
		.filter(Boolean)
		.map((line) => `\n${line}`)
		.join("");

/** docs/brand/lockup.svg: classes for the colours, switching to the dark palette with the viewer's colour scheme. */
export const lockupSvg = (identity: Identity, lockup: Lockup): string => {
	const { dark, light, name } = identity;
	const body = swapFills(
		lockup.body,
		'class="ink"',
		'class="signal"',
		light.secondary && 'class="secondary"',
		light.tertiary && 'class="tertiary"'
	);
	return `<svg aria-label="${name}" role="img" viewBox="0 0 ${lockup.width} ${lockup.height}" xmlns="http://www.w3.org/2000/svg">
	<title>${name}</title>
	<style>
		.ink { fill: ${light.ink}; }
		.signal { fill: ${light.accent}; }${extraRules(light, "\t\t")}
		@media (prefers-color-scheme: dark) {
			.ink { fill: ${dark.ink}; }
			.signal { fill: ${dark.accent}; }${extraRules(dark, "\t\t\t")}
		}
	</style>
	${body}
	<path class="ink" d="${lockup.inkPath}" />
	<path class="signal" d="${lockup.signalPath}" />
</svg>
`;
};

/** The lockup with explicit fills, for places that cannot use the classes (a rendered card, a component). */
export const lockupInline = (lockup: Lockup, colors: MarkColors): string => {
	const body = swapFills(
		lockup.body,
		`fill="${colors.ink}"`,
		`fill="${colors.accent}"`,
		colors.secondary && `fill="${colors.secondary}"`,
		colors.tertiary && `fill="${colors.tertiary}"`
	);
	return `<svg viewBox="0 0 ${lockup.width} ${lockup.height}" xmlns="http://www.w3.org/2000/svg">${body}<path d="${lockup.inkPath}" fill="${colors.ink}"/><path d="${lockup.signalPath}" fill="${colors.accent}"/></svg>`;
};

/**
 * docs/brand/wordmark.svg: the name alone, flat like the mark (black, and red for the accent word), for the Flutter splash.
 * A one-word name has no accent word, so all of it is black: the splash then draws it in one colour, not in the accent's.
 */
export const wordmarkSvg = (identity: Identity, lockup: Lockup): string => {
	const signalFill = lockup.inkPath ? "#FF0000" : "#000000";
	const capTop = BASELINE - Math.ceil(FONT_SIZE * 0.75);
	// Cap height above the baseline and a descender's depth below it, so a q, g or y is not cut off.
	const height = Math.ceil(FONT_SIZE * 0.75) + Math.ceil(FONT_SIZE * 0.25) + 2;
	const width = lockup.width - lockup.nameX - PAD_RIGHT;
	return `<svg viewBox="${lockup.nameX} ${capTop} ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
	<title>${identity.name}</title>
	<path d="${lockup.inkPath}" fill="#000000" />
	<path d="${lockup.signalPath}" fill="${signalFill}" />
</svg>
`;
};
