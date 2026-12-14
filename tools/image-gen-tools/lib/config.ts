/**
 * The schema of apps/<app>/image-gen.config.json and its loader. Everything app-specific (copy, screens, card order,
 * store targets, capture defines, website output) is validated here, once, so a generator never meets a half-valid
 * config. Colours and the font are design-token names, resolved in tokens.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

const TONES = ["dark", "light"] as const;
export type Tone = (typeof TONES)[number];

export const DEVICES = ["iphone", "ipad", "duo", "duo-closed", "macos"] as const;
export type Device = (typeof DEVICES)[number];

export const STORE_TARGETS = ["ios", "ios-6.3", "ios-fold", "android", "ipad", "android-tablet", "macos"] as const;
export type StoreTarget = (typeof STORE_TARGETS)[number];

/** The capture device whose screenshots a store target shows. Android shows the iPhone and iPad captures; `ios-6.3` is
 * the App Store's 6.1"/6.3" iPhone slot, the same iPhone captures on a 1206x2622 canvas.
 * `ios-fold` is the App Store's iPhone Duo (foldable) slot: the unfolded Duo (`duo`, landscape) with, on cards that ask
 * for it, the closed phone (`duo-closed`, the outer display) on a 2853x2007 canvas. */
export const TARGET_DEVICE: Readonly<Record<StoreTarget, Device>> = {
	android: "iphone",
	"android-tablet": "ipad",
	ios: "iphone",
	"ios-6.3": "iphone",
	"ios-fold": "duo",
	ipad: "ipad",
	macos: "macos",
};

const fraction = z.number().min(0).max(1);

const calloutSchema = z.strictObject({
	left: fraction,
	rect: z.tuple([fraction, fraction, fraction, fraction]),
	top: fraction,
	width: fraction,
});

const cardSchema = z.strictObject({
	body: z.string().min(1),
	bodyDesktop: z.string().optional(),
	bodyTablet: z.string().optional(),
	callout: calloutSchema.optional(),
	capture: z.string().min(1),
	/** `ios-fold` only: also show the closed (outer display) phone beside the open one. */
	closed: z.boolean().optional(),
	cover: z.boolean().optional(),
	name: z.string().regex(/^[a-z0-9-]+$/u, "use lowercase letters, digits and dashes: it becomes part of the file name"),
	pair: z.boolean().optional(),
	skip: z.array(z.enum(STORE_TARGETS)).optional(),
	title: z.string().min(1),
	variant: z.enum(["center", "left", "right"]),
});

const screenSchema = z.strictObject({
	action: z.string().min(1).optional(),
	name: z.string().regex(/^[a-z0-9_-]+$/iu, "use letters, digits, dashes and underscores: it becomes a file name"),
	route: z.string().startsWith("/"),
	waitMs: z.number().int().positive().optional(),
});

/** The design-token file brand colours and the font are read from, unless `brand.tokens` names a brand file. */
const DEFAULT_TOKENS_FILE = "ui-libs/design-tokens/src/tokens.json";

const colorsSchema = z.strictObject({
	accent: z.string().min(1),
	background: z.string().default("background"),
	body: z.string().default("textSecondary"),
	surface: z.string().default("surface"),
	text: z.string().default("text"),
});

const configSchema = z
	.strictObject({
		app: z.strictObject({
			brandName: z.string().min(1),
			icon: z.strictObject({ dark: z.string().min(1), light: z.string().min(1), logo: z.string().min(1) }),
		}),
		/** The App Store product page header (21:9 and 16:9): one screen per device kind, side by side. */
		appleHeader: z
			.strictObject({
				captures: z.partialRecord(z.enum(DEVICES), z.string().min(1)),
				title: z.string().min(1),
			})
			.optional(),
		brand: z.strictObject({
			colors: colorsSchema,
			font: z.string().default("sans"),
			tokens: z.string().min(1).default(DEFAULT_TOKENS_FILE),
		}),
		capture: z.strictObject({
			dartDefines: z.record(z.string(), z.string()).default({}),
			devices: z.array(z.enum(DEVICES)).min(1).default(["iphone"]),
			screens: z.array(screenSchema).min(1),
		}),
		featureGraphic: z.strictObject({ captures: z.array(z.string().min(1)).min(1).max(2), title: z.string().min(1) }),
		store: z.strictObject({
			cards: z.array(cardSchema).min(1),
			targets: z.array(z.enum(STORE_TARGETS)).min(1).default(["ios", "android"]),
		}),
		website: z.strictObject({
			publicDir: z.string().min(1),
			shareCard: z.strictObject({ title: z.string().min(1) }).optional(),
			shots: z
				.array(
					z.strictObject({
						capture: z.string().min(1),
						device: z.enum(DEVICES).default("iphone"),
						width: z.number().int().positive(),
					})
				)
				.default([]),
		}),
		/** The YouTube channel banner (2048x1152): one or two screens, the title beside them. Optional: the profile picture and watermark need no config. */
		youtube: z
			.strictObject({
				banner: z.strictObject({ captures: z.array(z.string().min(1)).min(1).max(2), title: z.string().min(1) }).optional(),
			})
			.optional(),
	})
	.superRefine((config, ctx) => {
		const issue = (pathParts: (string | number)[], message: string): void => {
			ctx.addIssue({ code: "custom", message, path: pathParts });
		};
		const screens = new Set(config.capture.screens.map((screen) => screen.name));
		if (screens.size !== config.capture.screens.length) {
			issue(["capture", "screens"], "screen names must be unique");
		}
		const known = (pathParts: (string | number)[], name: string): void => {
			if (!screens.has(name)) {
				issue(pathParts, `"${name}" is not a screen in capture.screens`);
			}
		};
		for (const [i, name] of config.featureGraphic.captures.entries()) {
			known(["featureGraphic", "captures", i], name);
		}
		for (const [i, name] of (config.youtube?.banner?.captures ?? []).entries()) {
			known(["youtube", "banner", "captures", i], name);
		}
		for (const [device, name] of Object.entries(config.appleHeader?.captures ?? {})) {
			known(["appleHeader", "captures", device], name);
			if (!config.capture.devices.includes(device as Device)) {
				issue(["appleHeader", "captures", device], `"${device}" is not in capture.devices`);
			}
		}
		if (config.appleHeader && Object.keys(config.appleHeader.captures).length === 0) {
			issue(["appleHeader", "captures"], "name a screen for at least one device");
		}
		for (const [i, shot] of config.website.shots.entries()) {
			known(["website", "shots", i, "capture"], shot.capture);
			if (!config.capture.devices.includes(shot.device)) {
				issue(["website", "shots", i, "device"], `"${shot.device}" is not in capture.devices`);
			}
		}
		const names = new Set<string>();
		for (const [i, card] of config.store.cards.entries()) {
			known(["store", "cards", i, "capture"], card.capture);
			if (names.has(card.name)) {
				issue(["store", "cards", i, "name"], `duplicate card name "${card.name}"`);
			}
			names.add(card.name);
		}
		for (const [i, target] of config.store.targets.entries()) {
			if (!config.capture.devices.includes(TARGET_DEVICE[target])) {
				issue(["store", "targets", i], `"${target}" needs "${TARGET_DEVICE[target]}" in capture.devices`);
			}
		}
		if (!config.capture.devices.includes("iphone")) {
			issue(["capture", "devices"], 'the feature graphic and share card show phones, so "iphone" is required');
		}
	});

export type Config = z.infer<typeof configSchema>;
export type Card = Config["store"]["cards"][number];
export type Variant = Card["variant"];

const CONFIG_FILE = "image-gen.config.json";

/** Reads and validates `<appRoot>/image-gen.config.json`, failing with every problem listed at once. */
export const loadConfig = (appRoot: string): Config => {
	const file = path.join(appRoot, CONFIG_FILE);
	if (!fs.existsSync(file)) {
		throw new Error(`Missing ${file}. Write one (schema: tools/image-gen-tools/README.md, "Config").`);
	}
	const result = configSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
	if (!result.success) {
		const lines = result.error.issues.map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`);
		throw new Error(`Invalid ${file}:\n${lines.join("\n")}`);
	}
	return result.data;
};
