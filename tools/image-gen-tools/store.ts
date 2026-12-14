/**
 * The store assets for one app, rendered from the captures (run `capture` first; this never captures anything):
 *
 * - store-assets/<target>/NN-<name>.png   one card per `store.cards` entry for each of `store.targets` (layouts and
 *   canvases in lib/store-design.ts). ios 1320x2868 (6.9"), ios-6.3 1206x2622 (6.1"/6.3"), android 1080x1920, ipad and android-tablet 2064x2752, macos
 *   2880x1800. Android shows the iPhone captures and android-tablet the iPad ones: Flutter renders the same UI.
 *   Cards are flattened to opaque RGB, since the stores reject transparency.
 * - feature-graphic/play-feature-graphic.png   1024x500, no alpha: the lockup and `featureGraphic.title` beside the
 *   `featureGraphic.captures` screens. Rendered at 2x and downscaled with Lanczos so the screens stay sharp.
 * - apple-header/apple-header-21x9.png (3840x1646) and apple-header-16x9.png (5244x2950)   only with `appleHeader`: the
 *   App Store product page header, `appleHeader.title` over one screen per device kind (lib/header.ts). The 16:9 file
 *   also serves the search result slot. Opaque RGB, rendered at 2x.
 * - apple-header/apple-search-3x2.png (3840x2560, the search result slot; the 16:9 file fits that slot too)   only with
 *   `appleHeader`, same design as the header.
 * - store-icons/app-store-icon-1024.png and play-store-icon-512.png   the light icon on the light background token
 *   (the App Store icon has no alpha, Apple rejects one with alpha).
 *
 * Everything lands in dist/<app>/store/. The icons are read from `app.icon` (made by flutter-brand-icons), never made here.
 *
 * Usage: pnpm nx run image-gen-tools:store [-- --app=<name>] [target...]
 * Naming one or more targets renders only their cards; with none it renders every configured target, the feature graphic
 * and the icons.
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { bannerDocument } from "./lib/banner.ts";
import { captureFile, dataUri, imageAspect, requireCaptures } from "./lib/captures.ts";
import { parseCli } from "./lib/cli.ts";
import type { Card, Device, StoreTarget, Tone } from "./lib/config.ts";
import { DEVICES, STORE_TARGETS, TARGET_DEVICE } from "./lib/config.ts";
import type { Context } from "./lib/context.ts";
import { createContext } from "./lib/context.ts";
import type { HeaderScreens } from "./lib/header.ts";
import { headerDocument } from "./lib/header.ts";
import { withRenderer } from "./lib/render.ts";
import type { Screens } from "./lib/store-design.ts";
import { CANVAS, cardDocument } from "./lib/store-design.ts";

const { app, positionals } = parseCli({
	description: "Render the store cards, the Play feature graphic, the App Store header and the store listing icons.",
	options: [
		{
			description: `Only these cards: ${STORE_TARGETS.join(", ")}. Default: all configured, plus graphic and icons.`,
			flag: "[target...]",
		},
	],
	usage: "pnpm nx run image-gen-tools:store [-- --app=<name>] [target...]",
});
const ctx = createContext(app);
const storeDir = path.join(ctx.dist, "store");

const requestedTargets = positionals.map((name) => {
	const target = STORE_TARGETS.find((candidate) => candidate === name);
	if (!target) {
		throw new Error(`Unknown target "${name}". Use ${STORE_TARGETS.join(", ")}.`);
	}
	if (!ctx.config.store.targets.includes(target)) {
		throw new Error(`"${target}" is not in store.targets of apps/${ctx.app}/image-gen.config.json.`);
	}
	return target;
});

const appIcon = (file: string): string => {
	const absolute = ctx.appFile(file);
	if (!fs.existsSync(absolute)) {
		throw new Error(`Missing apps/${ctx.app}/${file}: run the flutter-brand-icons skill (or your icon tool) first.`);
	}
	return absolute;
};

const screensOf = async (device: Device, capture: string, closed?: Screens): Promise<Screens> => {
	const dark = captureFile(ctx, device, capture, "dark");
	return {
		aspect: await imageAspect(dark),
		...(closed ? { closed } : {}),
		dark: dataUri(dark),
		light: dataUri(captureFile(ctx, device, capture, "light")),
	};
};

/** The card's capture, with the closed phone's capture of the same screen when the card shows one. */
const cardScreens = async (device: Device, card: Card, withClosed: boolean): Promise<Screens> =>
	screensOf(device, card.capture, withClosed ? await screensOf("duo-closed", card.capture) : undefined);

const renderCards = async (context: Context, target: StoreTarget): Promise<void> => {
	const cards = context.config.store.cards.filter((card) => !card.skip?.includes(target));
	const device = TARGET_DEVICE[target];
	requireCaptures(context, device, [...new Set(cards.map((card) => card.capture))]);
	const closedCards = target === "ios-fold" ? cards.filter((card) => card.closed || card.cover) : [];
	requireCaptures(context, "duo-closed", [...new Set(closedCards.map((card) => card.capture))]);
	// Dark ground then light, by position, so the rhythm survives a target skipping a card.
	const logos = { dark: dataUri(appIcon(context.config.app.icon.dark)), light: dataUri(appIcon(context.config.app.icon.light)) };

	const outDir = path.join(storeDir, "store-assets", target);
	fs.rmSync(outDir, { force: true, recursive: true });
	fs.mkdirSync(outDir, { recursive: true });

	const { h, scale, w } = CANVAS[target];
	await withRenderer({ height: h, scale, width: w }, async (render) => {
		for (const [i, card] of cards.entries()) {
			const tone: Tone = i % 2 === 0 ? "dark" : "light";
			// biome-ignore lint/performance/noAwaitInLoops: one browser page renders the cards in order
			const png = await render(
				cardDocument(context, target, card, tone, await cardScreens(device, card, closedCards.includes(card)), logos[tone])
			);
			const file = path.join(outDir, `${String(i + 1).padStart(2, "0")}-${card.name}.png`);
			await sharp(png).removeAlpha().png().toFile(file);
			console.log(`wrote ${path.relative(context.dist, file)}`);
		}
	});
};

const renderFeatureGraphic = async (context: Context): Promise<void> => {
	const { captures, title } = context.config.featureGraphic;
	requireCaptures(context, "iphone", captures);
	const [first, second = first] = captures;
	if (!(first && second)) {
		throw new Error("featureGraphic.captures needs at least one screen.");
	}
	const html = bannerDocument(context, {
		aspect: await imageAspect(captureFile(context, "iphone", first, "light")),
		back: dataUri(captureFile(context, "iphone", second, "dark")),
		front: dataUri(captureFile(context, "iphone", first, "light")),
		height: HEIGHT,
		logoSrc: dataUri(appIcon(context.config.app.icon.dark)),
		title,
		width: WIDTH,
	});
	const png = await withRenderer({ height: HEIGHT, scale: 2, width: WIDTH }, (render) => render(html));
	const outDir = path.join(storeDir, "feature-graphic");
	fs.mkdirSync(outDir, { recursive: true });
	const target = path.join(outDir, "play-feature-graphic.png");
	await sharp(png)
		.resize(WIDTH, HEIGHT, { kernel: "lanczos3" })
		.flatten({ background: context.brand.palette.dark.background })
		.png()
		.toFile(target);
	console.log(`wrote ${path.relative(context.dist, target)} (${WIDTH}x${HEIGHT}, no alpha)`);
};

/**
 * App Store Connect sizes, in pixels, for the product page header and the search result creative. Each is rendered at
 * half size and 2x.
 */
const APPLE_HEADERS = [
	{ file: "apple-header-21x9.png", h: 1646, w: 3840 },
	{ file: "apple-header-16x9.png", h: 2950, w: 5244 },
	{ file: "apple-search-3x2.png", h: 2560, w: 3840 },
] as const;

const renderAppleHeaders = async (context: Context): Promise<void> => {
	const header = context.config.appleHeader;
	if (!header) {
		return;
	}
	const screens: HeaderScreens = {};
	for (const device of DEVICES) {
		const capture = header.captures[device];
		if (capture) {
			requireCaptures(context, device, [capture]);
			// biome-ignore lint/performance/noAwaitInLoops: at most three small reads
			screens[device] = await screensOf(device, capture);
		}
	}
	const outDir = path.join(storeDir, "apple-header");
	fs.rmSync(outDir, { force: true, recursive: true });
	fs.mkdirSync(outDir, { recursive: true });
	for (const { file, h, w } of APPLE_HEADERS) {
		const size = { h: h / 2, w: w / 2 };
		// biome-ignore lint/performance/noAwaitInLoops: one size at a time keeps a single large page in memory
		const png = await withRenderer({ height: size.h, scale: 2, width: size.w }, (render) =>
			render(headerDocument(context, size, header.title, screens))
		);
		const target = path.join(outDir, file);
		await sharp(png).flatten({ background: context.brand.palette.dark.background }).png().toFile(target);
		console.log(`wrote ${path.relative(context.dist, target)} (${w}x${h}, no alpha)`);
	}
};

/** Google Play's feature graphic size. */
const WIDTH = 1024;
const HEIGHT = 500;

const ICONS = [
	{ alpha: false, file: "app-store-icon-1024.png", size: 1024 },
	{ alpha: true, file: "play-store-icon-512.png", size: 512 },
] as const;

const renderIcons = async (context: Context): Promise<void> => {
	const source = appIcon(context.config.app.icon.light);
	const outDir = path.join(storeDir, "store-icons");
	fs.mkdirSync(outDir, { recursive: true });
	await Promise.all(
		ICONS.map(async (icon) => {
			// flatten() bakes the transparent margin onto the background and drops alpha. ensureAlpha() puts back a fully
			// opaque channel only where the spec asks for alpha.
			let pipeline = sharp(source).resize(icon.size, icon.size).flatten({ background: context.brand.palette.light.background });
			if (icon.alpha) {
				pipeline = pipeline.ensureAlpha();
			}
			const target = path.join(outDir, icon.file);
			await pipeline.png().toFile(target);
			console.log(`wrote ${path.relative(context.dist, target)} (${icon.size}x${icon.size}, alpha: ${icon.alpha})`);
		})
	);
};

for (const target of requestedTargets.length > 0 ? requestedTargets : ctx.config.store.targets) {
	// biome-ignore lint/performance/noAwaitInLoops: the targets share the dist folder, so they run in order
	await renderCards(ctx, target);
}
if (requestedTargets.length === 0) {
	await renderFeatureGraphic(ctx);
	await renderAppleHeaders(ctx);
	await renderIcons(ctx);
}
