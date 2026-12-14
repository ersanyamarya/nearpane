/**
 * The store-listing design: one self-contained card per screenshot, rendered from HTML/CSS in Chromium. The layouts are a
 * fixed set shared by every app (a new layout is a change here, never a per-app template): `variant` left/center/right,
 * `cover` (brand lockup, two devices), `pair` (both themes) and `callout` (a crop of the capture in front of a phone),
 * on a phone, tablet or Mac window frame.
 *
 * Each card has a headline, one short line and one device bleeding off the bottom. Cards alternate between a dark
 * ground (the device shows the light theme) and a light ground (the device shows the dark theme), so both themes get
 * shown. Colours and the font come from the design tokens (tokens.ts), the copy from the config.
 *
 * Design canvas, in points: iPhone 440x956 @3x, Android 360x640 @3x, iPad 1032x1376 @2x, iPhone Duo 951x669 @3x, Mac 1440x900 @2x. Every
 * number below is in canvas points, so a card renders the same at any output scale.
 */
import type { Card, StoreTarget, Tone, Variant } from "./config.ts";
import type { Context } from "./context.ts";
import { deviceFrame } from "./device-frame.ts";

/** iPad and the Play tablet sets share a layout: both show the iPad captures in a tablet frame. */
const isTablet = (target: StoreTarget): boolean => target === "ipad" || target === "android-tablet";

type Canvas = { readonly h: number; readonly scale: number; readonly w: number };

export const CANVAS: Readonly<Record<StoreTarget, Canvas>> = {
	android: { h: 640, scale: 3, w: 360 },
	"android-tablet": { h: 1376, scale: 2, w: 1032 },
	ios: { h: 956, scale: 3, w: 440 },
	"ios-6.3": { h: 874, scale: 3, w: 402 },
	"ios-fold": { h: 669, scale: 3, w: 951 },
	ipad: { h: 1376, scale: 2, w: 1032 },
	macos: { h: 900, scale: 2, w: 1440 },
};

/** Both themes of one screen as PNG data URIs, and the capture's height over width. */
export type Screens = {
	readonly aspect: number;
	/** The closed phone's captures, loaded for `ios-fold` cards that ask for it. */
	readonly closed?: Screens;
	readonly dark: string;
	readonly light: string;
};

export const escapeHtml = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** Escapes, then turns `*word*` into the accent span and `\n` into a line break. */
export const titleHtml = (ctx: Context, title: string, tone: Tone): string =>
	escapeHtml(title)
		.replace(/\*(?<emphasis>.+?)\*/gu, `<span style="color:${ctx.brand.palette[tone].accent}">$1</span>`)
		.replaceAll("\n", "<br>");

/** The card ground: an accent glow in a corner over a background-to-surface gradient. */
export const ground = (ctx: Context, tone: Tone): string => {
	const colors = ctx.brand.palette[tone];
	return [
		`radial-gradient(120% 62% at 88% -4%, color-mix(in srgb, ${colors.accent} 22%, transparent), transparent 58%)`,
		`linear-gradient(180deg, ${colors.background} 0%, ${colors.surface} 100%)`,
	].join(",");
};

/** The document head every render shares: reset, bundled font, body size and colour. */
export const documentHead = (ctx: Context, size: { readonly h: number; readonly w: number }, background: string): string =>
	`<meta charset="utf-8"><style>${ctx.brand.fontFaces}
*{margin:0;padding:0;box-sizing:border-box}
body{width:${size.w}px;height:${size.h}px;overflow:hidden;font-family:${ctx.brand.fontFamily};background:${background}}</style>`;

const img = (src: string, style: string): string => `<img src="${src}" alt="" style="${style}" />`;

const edge = (ctx: Context, tone: Tone, share: number): string =>
	`color-mix(in srgb, ${ctx.brand.palette[tone].text} ${share}%, transparent)`;

type Callout = NonNullable<Card["callout"]>;

/** The crop of `src` shown in a box `callout.width` of the canvas wide; the box height follows the capture's aspect. */
const calloutHtml = (ctx: Context, src: string, aspect: number, callout: Callout, canvas: Canvas, tone: Tone): string => {
	const [fx, fy, fw, fh] = callout.rect;
	const w = callout.width * canvas.w;
	const imgW = w / fw;
	const imgH = imgW * aspect;
	const h = fh * imgH;
	return `<div style="position:absolute;left:${callout.left * canvas.w}px;top:${callout.top * canvas.h}px;width:${w}px;height:${h}px;z-index:6;border-radius:${canvas.w * 0.045}px;overflow:hidden;background:#fff;box-shadow:0 0 0 1px ${edge(ctx, tone, 14)},0 ${canvas.w * 0.04}px ${canvas.w * 0.11}px rgba(0,0,0,0.42)">
		${img(src, `position:absolute;left:${-fx * imgW}px;top:${-fy * imgH}px;width:${imgW}px;height:${imgH}px`)}
	</div>`;
};

/** The Mac window's title bar height at `k = 1`. */
export const MAC_BAR = 28;

/** A Mac window: our own title bar above the whole capture. The capture is the window's content only (the app draws no
 * title bar of its own), so nothing is cropped. `k` scales the bar, corners and shadow (1 on the Mac cards). */
export const macWindow = (
	ctx: Context,
	src: string,
	aspect: number,
	theme: Tone,
	opts: { k?: number; left: number; top: number; width: number; z: number }
): string => {
	const k = opts.k ?? 1;
	const bar = ctx.brand.palette[theme].surface;
	const dot = (color: string): string =>
		`<span style="width:${11 * k}px;height:${11 * k}px;border-radius:50%;background:${color}"></span>`;
	return `<div style="position:absolute;left:${opts.left}px;top:${opts.top}px;width:${opts.width}px;z-index:${opts.z};border-radius:${14 * k}px;overflow:hidden;background:${bar};box-shadow:0 0 0 ${k}px ${edge(ctx, theme, 14)},0 ${40 * k}px ${110 * k}px rgba(0,0,0,0.46)">
		<div style="height:${MAC_BAR * k}px;display:flex;align-items:center;gap:${8 * k}px;padding-left:${14 * k}px;background:${bar}">${dot("#FF5F57")}${dot("#FEBC2E")}${dot("#28C840")}</div>
		${img(src, `display:block;width:${opts.width}px;height:${aspect * opts.width}px`)}
	</div>`;
};

const deviceKind = (target: StoreTarget): "ipad" | "iphone" | "punch" | "tablet" => {
	if (target === "ipad") {
		return "ipad";
	}
	if (target === "android-tablet") {
		return "tablet";
	}
	return target === "android" ? "punch" : "iphone";
};

type Placed = { left: number; tilt: number; top: number; width: number; z: number };

const TILT: Readonly<Record<Variant, number>> = { center: 0, left: -3, right: 3 };

/** Left edge in canvas points: centred, or towards the right or left edge. The margin leaves room for the tilt, so the
 * device (and the app on it) stays whole on the canvas. */
const placedLeft = (variant: Variant, w: number, width: number): number => {
	if (variant === "center") {
		return (w - width) / 2;
	}
	return variant === "right" ? w * 0.95 - width : w * 0.05;
};

/** Where a single device starts, as a share of the canvas height. */
const DEVICE_TOP: Readonly<Record<StoreTarget, number>> = {
	android: 0.33,
	"android-tablet": 0.43,
	ios: 0.3,
	"ios-6.3": 0.3,
	"ios-fold": 0.43,
	ipad: 0.43,
	macos: 0.3,
};

/** The cover headline is longer than the others, so each canvas sets it smaller to stay on two lines. */
const COVER_TITLE_SCALE: Readonly<Record<StoreTarget, number>> = {
	android: 0.7,
	"android-tablet": 0.6,
	ios: 0.86,
	"ios-6.3": 0.86,
	"ios-fold": 0.6,
	ipad: 0.6,
	macos: 1,
};

/** Device placement for the single-device cards, in canvas points. */
const place = (target: StoreTarget, variant: Variant): Placed => {
	const { h, w } = CANVAS[target];
	const width = Math.round(w * (isTablet(target) ? 0.92 : 0.8));
	const top = Math.round(h * DEVICE_TOP[target]);
	return { left: placedLeft(variant, w, width), tilt: TILT[variant], top, width, z: 3 };
};

const frameHtml = (target: StoreTarget, src: string, aspect: number, p: Placed): string =>
	deviceFrame(src, {
		aspect,
		kind: deviceKind(target),
		left: p.left,
		tiltDeg: p.tilt,
		top: p.top,
		width: p.width,
		zIndex: p.z,
	});

type CopyMetrics = { bodySize: number; k: number; pad: number; titleSize: number; top: number };

/** Type sizes and offsets for a target's copy, in canvas points. The Mac canvas uses fixed sizes; the others scale from 440 pt. */
const copyMetrics = (card: Card, target: StoreTarget): CopyMetrics => {
	if (target === "macos") {
		return { bodySize: 24, k: 1, pad: 88, titleSize: 66, top: 76 };
	}
	if (target === "ios-fold") {
		return { bodySize: 21, k: 1, pad: 56, titleSize: 52 * (card.cover ? COVER_TITLE_SCALE[target] : 1), top: 56 };
	}
	const k = CANVAS[target].w / 440;
	const coverScale = COVER_TITLE_SCALE[target];
	return { bodySize: 17 * k, k, pad: 28 * k, titleSize: 46 * k * (card.cover ? coverScale : 1), top: 62 * k };
};

/** The wording for a target: tablet and desktop variants where the phone copy would overclaim. */
const bodyFor = (card: Card, target: StoreTarget): string => {
	if (isTablet(target) && card.bodyTablet) {
		return card.bodyTablet;
	}
	if (target === "macos" && card.bodyDesktop) {
		return card.bodyDesktop;
	}
	return card.body;
};

/** The brand lockup: icon and the upper-cased brand name, shown on a cover card and on the banners. */
export const lockup = (
	ctx: Context,
	logoSrc: string,
	tone: Tone,
	size: { readonly gap: number; readonly icon: number; readonly radius: number; readonly text: number }
): string =>
	`<div style="display:flex;align-items:center;gap:${size.gap}px">
		${img(logoSrc, `width:${size.icon}px;height:${size.icon}px;border-radius:${size.radius}px`)}
		<span style="font-size:${size.text}px;font-weight:700;letter-spacing:0.14em;color:${ctx.brand.palette[tone].text}">${escapeHtml(ctx.config.app.brandName.toUpperCase())}</span>
	</div>`;

/** The copy column of an `ios-fold` card, in canvas points: the devices stand to its right and below it. */
const FOLD_COPY_WIDTH = 380;

/** The unfolded Duo (a landscape tablet frame, bleeding off the bottom right) and, when asked, the closed phone in front. */
const foldDevices = (
	target: StoreTarget,
	shown: string,
	aspect: number,
	closed: string | undefined,
	closedAspect: number
): string => {
	const { h, w } = CANVAS[target];
	const openWidth = closed ? 640 : 740;
	const open = deviceFrame(shown, {
		aspect,
		kind: "fold",
		left: w - openWidth - 28,
		tiltDeg: 0,
		top: h * (closed ? 0.44 : 0.47),
		width: openWidth,
		zIndex: 3,
	});
	if (!closed) {
		return open;
	}
	return (
		open + deviceFrame(closed, { aspect: closedAspect, kind: "folded", left: 48, tiltDeg: 0, top: h * 0.5, width: 230, zIndex: 4 })
	);
};

const copyBlock = (ctx: Context, card: Card, tone: Tone, target: StoreTarget, logoSrc: string): string => {
	const mac = target === "macos";
	const { bodySize, k, pad, titleSize, top } = copyMetrics(card, target);
	const colors = ctx.brand.palette[tone];
	const copyWidth = target === "ios-fold" ? FOLD_COPY_WIDTH : CANVAS[target].w - 2 * pad;
	const mark = card.cover
		? `<div style="margin-bottom:${mac ? 30 : 22 * k}px">${lockup(ctx, logoSrc, tone, mac ? { gap: 12, icon: 52, radius: 12, text: 30 } : { gap: 12 * k, icon: 40 * k, radius: 9 * k, text: 24 * k })}</div>`
		: "";
	return `<div id="copy" style="position:absolute;left:${pad}px;top:${top}px;width:${mac ? 760 : copyWidth}px;z-index:7">
		${mark}
		<h1 style="margin:0;font-size:${titleSize}px;line-height:1.05;font-weight:700;letter-spacing:-0.025em;color:${colors.text}">${titleHtml(ctx, card.title, tone)}</h1>
		<p style="margin:${mac ? 20 : 14 * k}px 0 0;max-width:${mac ? 640 : 360 * k}px;font-size:${bodySize}px;line-height:1.42;font-weight:600;color:${colors.body}">${escapeHtml(bodyFor(card, target))}</p>
	</div>`;
};

/** The cover and pair layout: the same screen twice, in both themes, overlapping. */
const coverDevices = (ctx: Context, target: StoreTarget, screens: Screens): string => {
	const { h, w } = CANVAS[target];
	if (target === "macos") {
		return (
			macWindow(ctx, screens.dark, screens.aspect, "dark", { left: 70, top: 500, width: 900, z: 2 }) +
			macWindow(ctx, screens.light, screens.aspect, "light", { left: 420, top: 560, width: 1000, z: 3 })
		);
	}
	const tablet = isTablet(target);
	const width = Math.round(w * (tablet ? 0.6 : 0.56));
	const back = { left: w * (tablet ? 0.4 : 0.42), tilt: 6, top: h * (tablet ? 0.56 : 0.5), width, z: 2 };
	const front = { left: w * (tablet ? 0.04 : 0.05), tilt: -6, top: h * (tablet ? 0.5 : 0.45), width, z: 3 };
	return frameHtml(target, screens.dark, screens.aspect, back) + frameHtml(target, screens.light, screens.aspect, front);
};

/** A complete HTML document for one card at one size. `tone` picks the ground; the device shows the other theme. */
export const cardDocument = (
	ctx: Context,
	target: StoreTarget,
	card: Card,
	tone: Tone,
	screens: Screens,
	logoSrc: string
): string => {
	const canvas = CANVAS[target];
	const shown = tone === "dark" ? screens.light : screens.dark;
	const shownTheme: Tone = tone === "dark" ? "light" : "dark";
	let devices: string;
	if (target === "ios-fold") {
		const closed = card.closed || card.cover ? screens.closed : undefined;
		devices = foldDevices(
			target,
			shown,
			screens.aspect,
			closed && (tone === "dark" ? closed.light : closed.dark),
			closed?.aspect ?? 1
		);
	} else if (card.cover || card.pair) {
		devices = coverDevices(ctx, target, screens);
	} else if (target === "macos") {
		devices = macWindow(ctx, shown, screens.aspect, shownTheme, { left: 88, top: 330, width: 1264, z: 3 });
	} else {
		devices = frameHtml(target, shown, screens.aspect, place(target, card.variant));
	}
	// A callout is a crop of the device's own capture, so it shows the theme opposite to the ground. Phones only.
	const callout =
		card.callout && !(card.cover || card.pair) && (target === "ios" || target === "ios-6.3" || target === "android")
			? calloutHtml(ctx, shown, screens.aspect, card.callout, canvas, tone)
			: "";

	return `<!doctype html><html><head>${documentHead(ctx, canvas, ctx.brand.palette[tone].background)}</head><body>
<div style="position:absolute;inset:0;background:${ground(ctx, tone)}"></div>
${copyBlock(ctx, card, tone, target, logoSrc)}
<div id="devices" style="position:absolute;inset:0">${devices}${callout}</div>
<script>
${
	target === "ios-fold"
		? ""
		: `// A long line of copy must never run into the devices: if it would, move them down (they bleed off the bottom anyway).
document.fonts.ready.then(() => {
	const copyBottom = document.getElementById("copy").getBoundingClientRect().bottom;
	const stage = document.getElementById("devices");
	const top = Math.min(...[...stage.children].map((el) => el.getBoundingClientRect().top));
	const gap = ${Math.round(canvas.w * 0.03)};
	if (top < copyBottom + gap) stage.style.transform = "translateY(" + (copyBottom + gap - top) + "px)";
});`
}
</script>
</body></html>`;
};
