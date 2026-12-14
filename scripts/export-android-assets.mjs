// Nearpane's Android image files that the brand tool's banner target does not draw, made from docs/brand/mark.svg and
// docs/brand/wordmark.svg with the colours in ui-libs/design-tokens (run by `pnpm brand`, after the brand tool). The banner and the
// Play feature graphic come from the `banner` target in brand.config.json. This script writes:
//   app/src/main/res/mipmap-<density>/ic_launcher.png             legacy launcher icon: the mark on the ink ground
//   app/src/main/res/mipmap-<density>/ic_launcher_foreground.png  adaptive icon foreground, 108 dp
//   app/src/main/res/drawable-nodpi/splash_icon.png               the Android 12 splash icon
//   app/src/main/res/drawable-nodpi/splash_screen.png and drawable-port-nodpi/splash_screen.png   the full-screen splash, the mark over the name
//   docs/assets/store/play-icon-512.png                           the Play Store icon
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import sharp from "sharp";

const ROOT = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), "utf8");
const at = (path) => new URL(path, ROOT).pathname;
const palette = JSON.parse(read("ui-libs/design-tokens/src/tokens.json")).color.dark;
const mark = read("docs/brand/mark.svg");
const wordmark = read("docs/brand/wordmark.svg");

const paint = (svg) =>
	svg
		.replaceAll('fill="#000000"', `fill="${palette.ink}"`)
		.replaceAll('fill="#FF0000"', `fill="${palette.accent}"`)
		.replaceAll('fill="#0000FF"', `fill="${palette.secondary}"`)
		.replaceAll('fill="#00FF00"', `fill="${palette.outline}"`);
const png = (svg, width, height) =>
	sharp(Buffer.from(svg.replace("<svg ", `<svg width="${width}" height="${height}" `)), { density: 72 * 4 })
		.resize(width, height)
		.png()
		.toBuffer();
const save = async (file, image) => {
	mkdirSync(dirname(at(file)), { recursive: true });
	await image.png().toFile(at(file));
	process.stdout.write(`wrote ${file}\n`);
};
const clear = { alpha: 0, b: 0, g: 0, r: 0 };
const canvas = (width, height, background) => sharp({ create: { background, channels: 4, height, width } });

/** The mark, `share` of a square canvas, centred on `background` (transparent by default). */
const markOnSquare = async (px, share, background = clear) => {
	const inner = Math.round(px * share);
	return canvas(px, px, background).composite([{ gravity: "center", input: await png(paint(mark), inner, inner) }]);
};

const LEGACY = { hdpi: 72, mdpi: 48, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
const FOREGROUND = { hdpi: 162, mdpi: 108, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };
for (const [density, px] of Object.entries(LEGACY)) {
	await save(`app/src/main/res/mipmap-${density}/ic_launcher.png`, await markOnSquare(px, 0.62, palette.background));
}
for (const [density, px] of Object.entries(FOREGROUND)) {
	await save(`app/src/main/res/mipmap-${density}/ic_launcher_foreground.png`, await markOnSquare(px, 0.56));
}
await save("app/src/main/res/drawable-nodpi/splash_icon.png", await markOnSquare(1152, 0.66));
await save("docs/assets/store/play-icon-512.png", await markOnSquare(512, 0.62, palette.background));

// The splash screens: the mark over the name, centred on the ground. The name's size is a font size in px, as the old design set it.
const box = /viewBox="(?<x>[\d.-]+) (?<y>[\d.-]+) (?<w>[\d.]+) (?<h>[\d.]+)"/u.exec(wordmark).groups;
const wordmarkAt = async (fontPx) => {
	const scale = fontPx / (Number(box.h) - 2);
	const [width, height] = [Math.round(Number(box.w) * scale), Math.round(Number(box.h) * scale)];
	return { height, image: await png(paint(wordmark), width, height), width };
};
const splash = async (width, height, markPx, fontPx, gap) => {
	const name = await wordmarkAt(fontPx);
	const total = markPx + gap + name.height;
	const top = Math.round((height - total) / 2);
	return canvas(width, height, palette.background).composite([
		{ input: await png(paint(mark), markPx, markPx), left: Math.round((width - markPx) / 2), top },
		{ input: name.image, left: Math.round((width - name.width) / 2), top: top + markPx + gap },
	]);
};
await save("app/src/main/res/drawable-nodpi/splash_screen.png", await splash(1920, 1080, 300, 96, 48));
await save("app/src/main/res/drawable-port-nodpi/splash_screen.png", await splash(1080, 1920, 360, 80, 40));
