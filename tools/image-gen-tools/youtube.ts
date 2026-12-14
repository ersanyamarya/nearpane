/**
 * The YouTube channel's images for one app, rendered from the brand and the app icon (the banner also needs the
 * captures: run `capture` first):
 *
 * - youtube/profile-picture-800.png   800x800 light icon on the light background token. YouTube shows it as a circle.
 * - youtube/watermark-150.png         150x150 light icon with transparency, for the corner of the videos.
 * - youtube/banner-2048x1152.png      only with `youtube.banner`: the title beside two phones (lib/youtube.ts). No alpha.
 *
 * Everything lands in dist/<app>/youtube/. The icons are read from `app.icon`, never made here.
 *
 * Usage: pnpm nx run image-gen-tools:youtube [-- --app=<name>]
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { captureFile, dataUri, imageAspect, requireCaptures } from "./lib/captures.ts";
import { parseCli } from "./lib/cli.ts";
import { createContext } from "./lib/context.ts";
import { withRenderer } from "./lib/render.ts";
import { BANNER, youtubeBannerDocument } from "./lib/youtube.ts";

const { app } = parseCli({
	description: "Render the YouTube profile picture, watermark and channel banner.",
	usage: "pnpm nx run image-gen-tools:youtube [-- --app=<name>]",
});
const ctx = createContext(app);
const outDir = path.join(ctx.dist, "youtube");
fs.mkdirSync(outDir, { recursive: true });

const appIcon = (file: string): string => {
	const absolute = ctx.appFile(file);
	if (!fs.existsSync(absolute)) {
		throw new Error(`Missing apps/${ctx.app}/${file}: run the flutter-brand-icons skill (or your icon tool) first.`);
	}
	return absolute;
};

const light = appIcon(ctx.config.app.icon.light);
await sharp(light)
	.resize(800, 800)
	.flatten({ background: ctx.brand.palette.light.background })
	.png()
	.toFile(path.join(outDir, "profile-picture-800.png"));
console.log("wrote youtube/profile-picture-800.png (800x800, no alpha)");

await sharp(light).resize(150, 150).png().toFile(path.join(outDir, "watermark-150.png"));
console.log("wrote youtube/watermark-150.png (150x150, alpha)");

const banner = ctx.config.youtube?.banner;
if (banner) {
	const [first, second = first] = banner.captures;
	if (!(first && second)) {
		throw new Error("youtube.banner.captures needs at least one screen.");
	}
	requireCaptures(ctx, "iphone", banner.captures);
	const html = youtubeBannerDocument(ctx, {
		aspect: await imageAspect(captureFile(ctx, "iphone", first, "light")),
		back: dataUri(captureFile(ctx, "iphone", second, "dark")),
		front: dataUri(captureFile(ctx, "iphone", first, "light")),
		logoSrc: dataUri(appIcon(ctx.config.app.icon.dark)),
		title: banner.title,
	});
	const png = await withRenderer({ height: BANNER.h, scale: BANNER.scale, width: BANNER.w }, (render) => render(html));
	await sharp(png)
		.flatten({ background: ctx.brand.palette.dark.background })
		.png()
		.toFile(path.join(outDir, "banner-2048x1152.png"));
	console.log("wrote youtube/banner-2048x1152.png (2048x1152, no alpha)");
}
