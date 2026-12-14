/**
 * The brand's identity, read once from docs/brand/brand.config.json: its name, its mark, the font of the name and the two
 * colours, as token names. Everything the generators draw comes from here and from ui-libs/design-tokens.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { usedRoles } from "./mark.ts";

export const BRAND_DIR = "docs/brand";

const identitySchema = z.strictObject({
	accentName: z.boolean().default(true),
	colors: z.strictObject({
		accent: z.string().min(1),
		ink: z.string().min(1),
		secondary: z.string().min(1).optional(),
		tertiary: z.string().min(1).optional(),
	}),
	font: z.string().min(1),
	mark: z.string().min(1),
	name: z.string().min(1),
});

const tokensSchema = z.object({
	color: z.object({ dark: z.record(z.string(), z.string()), light: z.record(z.string(), z.string()) }),
	font: z.record(
		z.string(),
		z.object({ family: z.string(), files: z.array(z.object({ file: z.string(), weight: z.number() })).min(1) })
	),
});

export type Tone = {
	readonly accent: string;
	readonly background: string;
	readonly ink: string;
	readonly secondary?: string;
	readonly tertiary?: string;
};

export type Identity = {
	/** Whether the last word of the name takes the accent colour (the default) or the whole name stays in the ink. */
	readonly accentName: boolean;
	readonly dark: Tone;
	/** Absolute path of the bold font file the name is drawn with. */
	readonly fontFile: string;
	readonly light: Tone;
	/** The mark's SVG source. */
	readonly mark: string;
	readonly name: string;
};

export type TokenFont = {
	/** `@font-face` rules for every bundled weight, files inlined, so a render never reaches for a hosted font. */
	readonly css: string;
	readonly family: string;
	/** The bundled weights, as file names in ui-libs/design-tokens/fonts (TTF; the WOFF2 sits beside each). */
	readonly files: readonly { readonly file: string; readonly weight: number }[];
};

const FONTS_DIR = "ui-libs/design-tokens/fonts";

/** A font from tokens.json by its token name (`sans`, `mono`), never by a family name written in code. */
export const tokenFont = (repoRoot: string, key: string): TokenFont => {
	const tokens = tokensSchema.parse(readJson(path.join(repoRoot, "ui-libs/design-tokens/src/tokens.json")));
	const font = tokens.font[key];
	if (!font) {
		throw new Error(`No font token "${key}" in tokens.json (${Object.keys(tokens.font).join(", ")}).`);
	}
	const css = font.files
		.map(({ file, weight }) => {
			const data = fs.readFileSync(path.join(repoRoot, FONTS_DIR, file)).toString("base64");
			return `@font-face{font-family:"${font.family}";font-weight:${weight};src:url(data:font/ttf;base64,${data}) format("truetype")}`;
		})
		.join("\n");
	return { css, family: font.family, files: font.files };
};

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, "utf8"));

export const readIdentity = (repoRoot: string): Identity => {
	const config = identitySchema.parse(readJson(path.join(repoRoot, BRAND_DIR, "brand.config.json")));
	const tokens = tokensSchema.parse(readJson(path.join(repoRoot, "ui-libs/design-tokens/src/tokens.json")));
	const family = tokens.font[config.font];
	if (!family) {
		throw new Error(`brand.config.json: font "${config.font}" is not in tokens.json (${Object.keys(tokens.font).join(", ")}).`);
	}
	const [bold] = [...family.files].sort((a, b) => b.weight - a.weight);
	const tone = (name: "dark" | "light"): Tone => {
		const colors = tokens.color[name];
		const pick = (key: string): string => {
			const value = colors[key];
			if (!value) {
				throw new Error(`brand.config.json: colour "${key}" is not in tokens.json (${Object.keys(colors).join(", ")}).`);
			}
			return value;
		};
		return {
			accent: pick(config.colors.accent),
			background: pick("background"),
			ink: pick(config.colors.ink),
			...(config.colors.secondary && { secondary: pick(config.colors.secondary) }),
			...(config.colors.tertiary && { tertiary: pick(config.colors.tertiary) }),
		};
	};
	const markSvg = fs.readFileSync(path.join(repoRoot, BRAND_DIR, config.mark), "utf8");
	const used = usedRoles(markSvg);
	if (used.secondary && !config.colors.secondary) {
		throw new Error(`${config.mark} uses the secondary placeholder (#0000FF) but brand.config.json has no colors.secondary.`);
	}
	if (used.tertiary && !config.colors.tertiary) {
		throw new Error(`${config.mark} uses the tertiary placeholder (#00FF00) but brand.config.json has no colors.tertiary.`);
	}
	return {
		accentName: config.accentName,
		dark: tone("dark"),
		fontFile: path.join(repoRoot, "ui-libs/design-tokens/fonts", bold?.file ?? ""),
		light: tone("light"),
		mark: markSvg,
		name: config.name,
	};
};
