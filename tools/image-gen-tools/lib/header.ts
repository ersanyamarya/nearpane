/**
 * The App Store product page header (and search result) artwork: a short headline over the app on every device kind in
 * `appleHeader.captures`, side by side and centred. Apple crops these per device and orientation, so the focal point
 * stays in the middle and the edges carry only the ground.
 */
import type { Device } from "./config.ts";
import type { Context } from "./context.ts";
import { deviceFrame, widthForHeight } from "./device-frame.ts";
import type { Screens } from "./store-design.ts";
import { documentHead, MAC_BAR, macWindow, titleHtml } from "./store-design.ts";

export type HeaderScreens = Partial<Record<Device, Screens>>;

/** Left to right. The Mac sits in the middle, so the tablet and the phone overlap its lower corners. */
const ORDER: readonly Device[] = ["ipad", "macos", "iphone"];

/** Device heights as a share of the stage: the Mac fills it, the others stand in front, shorter. */
const HEIGHT_SHARE: Readonly<Record<Device, number>> = { duo: 0.82, "duo-closed": 0.7, ipad: 0.82, iphone: 0.7, macos: 1 };

/** The Mac window's width at which its bar is drawn at `k = 1`. */
const MAC_BASE_WIDTH = 1000;

type Placed = { device: Device; height: number; width: number };

const widthOf = (device: Device, aspect: number, height: number): number => {
	if (device === "macos") {
		return height / (MAC_BAR / MAC_BASE_WIDTH + aspect);
	}
	return widthForHeight(device === "ipad" ? "ipad" : "iphone", aspect, height);
};

export const headerDocument = (
	ctx: Context,
	size: { readonly h: number; readonly w: number },
	title: string,
	screens: HeaderScreens
): string => {
	const { h, w } = size;
	const colors = ctx.brand.palette.dark;
	const titleSize = h * 0.075;
	const titleTop = h * 0.08;
	const lines = title.split("\n").length;
	const stageTop = titleTop + titleSize * 1.08 * lines + h * 0.06;
	const stageBottom = h * 0.93;

	const devices = ORDER.filter((device) => screens[device]);
	const layout = (stageHeight: number): Placed[] =>
		devices.map((device) => {
			const height = stageHeight * HEIGHT_SHARE[device];
			return { device, height, width: widthOf(device, screens[device]?.aspect ?? 1, height) };
		});
	// Neighbours overlap by a share of the narrower one, so the group reads as one shot.
	const overlap = (a: Placed, b: Placed): number => 0.3 * Math.min(a.width, b.width);
	const span = (devicesRow: Placed[]): number =>
		devicesRow.reduce((sum, p, i) => sum + p.width - (i > 0 ? overlap(devicesRow[i - 1] as Placed, p) : 0), 0);

	const stage = stageBottom - stageTop;
	let row = layout(stage);
	const maxSpan = w * 0.86;
	// On a taller canvas (3:2) the width caps the row, so it comes out shorter than the stage. Share the height it leaves
	// above the title, under the devices and between them, rather than leaving one empty band under the title.
	let shift = 0;
	if (span(row) > maxSpan) {
		const fitted = (stage * maxSpan) / span(row);
		row = layout(fitted);
		shift = (stage - fitted) / 3;
	}

	// The Mac shows the light theme; the devices in front of it the dark one. Without a Mac, the tablet takes light.
	const lightDevice: Device = screens.macos ? "macos" : "ipad";
	let left = (w - span(row)) / 2;
	const html = row.map((p, i) => {
		if (i > 0) {
			left -= overlap(row[i - 1] as Placed, p);
		}
		const shot = screens[p.device] as Screens;
		const src = p.device === lightDevice ? shot.light : shot.dark;
		const top = stageBottom - shift - p.height;
		const z = p.device === "macos" ? 2 : 3 + i;
		const out =
			p.device === "macos"
				? macWindow(ctx, src, shot.aspect, "light", { k: p.width / MAC_BASE_WIDTH, left, top, width: p.width, z })
				: deviceFrame(src, {
						aspect: shot.aspect,
						kind: p.device === "ipad" ? "ipad" : "iphone",
						left,
						tiltDeg: 0,
						top,
						width: p.width,
						zIndex: z,
					});
		left += p.width;
		return out;
	});

	const glow = `radial-gradient(60% 70% at 50% 0%, color-mix(in srgb, ${colors.accent} 24%, transparent), transparent 70%)`;
	return `<!doctype html><html><head>${documentHead(ctx, size, colors.background)}</head><body>
<div style="position:absolute;inset:0;background:${glow},linear-gradient(180deg, ${colors.background} 0%, ${colors.surface} 100%)"></div>
<h1 style="position:absolute;left:0;right:0;top:${titleTop + shift}px;text-align:center;font-size:${titleSize}px;line-height:1.08;font-weight:700;letter-spacing:-0.025em;color:${colors.text}">${titleHtml(ctx, title, "dark")}</h1>
${html.join("\n")}
</body></html>`;
};
