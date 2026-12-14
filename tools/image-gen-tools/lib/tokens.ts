/**
 * Brand colours and the font, read from ui-libs/design-tokens by token name. The font is embedded as base64 @font-face
 * rules built from the token's bundled files (ui-libs/design-tokens/fonts), so a render never reaches for Google Fonts.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Config, Tone } from "./config.ts";

const FONTS_DIR = "ui-libs/design-tokens/fonts";

const tokensSchema = z.object({
	color: z.object({ dark: z.record(z.string(), z.string()), light: z.record(z.string(), z.string()) }),
	font: z.record(
		z.string(),
		z.object({ family: z.string(), files: z.array(z.object({ file: z.string(), weight: z.number() })).min(1) })
	),
});

/** Colours one ground needs. `accent` marks the key word of a headline. */
export type ToneColors = {
	readonly accent: string;
	readonly background: string;
	readonly body: string;
	readonly surface: string;
	readonly text: string;
};

export type Palette = Readonly<Record<Tone, ToneColors>>;

export type Brand = {
	/** `@font-face` rules for every bundled weight, files inlined. */
	readonly fontFaces: string;
	/** A CSS `font-family` value: the token's family, then system fallbacks. */
	readonly fontFamily: string;
	readonly palette: Palette;
};

/** Reads the palette and font the config names. A token name that does not exist fails with the names that do. */
export const loadBrand = (repoRoot: string, brand: Config["brand"]): Brand => {
	const tokensFile = brand.tokens;
	const tokens = tokensSchema.parse(JSON.parse(fs.readFileSync(path.join(repoRoot, tokensFile), "utf8")));

	const colorOf = (tone: Tone, role: string, token: string): string => {
		const value = tokens.color[tone][token];
		if (!value) {
			throw new Error(
				`brand.colors.${role}: no color token "${token}" (${tone}) in ${tokensFile}. Known: ${Object.keys(tokens.color[tone]).join(", ")}.`
			);
		}
		return value;
	};
	const toneColors = (tone: Tone): ToneColors => ({
		accent: colorOf(tone, "accent", brand.colors.accent),
		background: colorOf(tone, "background", brand.colors.background),
		body: colorOf(tone, "body", brand.colors.body),
		surface: colorOf(tone, "surface", brand.colors.surface),
		text: colorOf(tone, "text", brand.colors.text),
	});

	const font = tokens.font[brand.font];
	if (!font) {
		throw new Error(`brand.font: no font token "${brand.font}" in ${tokensFile}. Known: ${Object.keys(tokens.font).join(", ")}.`);
	}
	const fontFaces = font.files
		.map(({ file, weight }) => {
			const data = fs.readFileSync(path.join(repoRoot, FONTS_DIR, file)).toString("base64");
			return `@font-face{font-family:"${font.family}";font-style:normal;font-weight:${weight};src:url(data:font/ttf;base64,${data}) format("truetype")}`;
		})
		.join("\n");

	return {
		fontFaces,
		fontFamily: `"${font.family}", system-ui, sans-serif`,
		palette: { dark: toneColors("dark"), light: toneColors("light") },
	};
};
