import fs from "node:fs";

/** A device around one screenshot: a photo-real PNG overlay with the screen cut out, or (Android tablet) a bezel drawn in CSS. */

/** The photo-real overlays (assets/, made by `cut-devices.ts`) plus `tablet`, the CSS frame for Android tablets. */
type DeviceKind = "fold" | "folded" | "ipad" | "iphone" | "punch" | "tablet";

export type DeviceFrame = {
	readonly kind: DeviceKind;
	readonly width: number;
	/** Height / width of the screenshot. The device is sized around it, so the whole capture shows, uncropped. */
	readonly aspect: number;
	readonly tiltDeg: number;
	readonly left: number;
	readonly top: number;
	readonly zIndex?: number;
};

/**
 * One tilted device holding the screenshot `src` (a data URI). `k` scales every bezel measurement from the size it was
 * drawn at, so the same frame works at any size: store cards, the Play feature graphic, the share card.
 */
/** The CSS frames' bezel padding as a share of their width: the Android tablet (760 pt) and the Android phone (320 pt). */
const padShare = (kind: "punch" | "tablet"): number => (kind === "tablet" ? 16 / 760 : 9 / 320);

type OverlayKind = Exclude<DeviceKind, "punch" | "tablet">;

/** The overlay file (without extension) behind each photo-real kind. */
const OVERLAY_FILE: Record<OverlayKind, string> = {
	fold: "duo-open",
	folded: "duo-closed",
	ipad: "ipad",
	iphone: "iphone",
};

/** An overlay's size and screen box, in its own pixels (assets/devices.json). */
type Overlay = { readonly h: number; readonly hole: { h: number; w: number; x: number; y: number }; readonly w: number };

let overlaySizes: Record<string, Overlay> | undefined;
const overlayOf = (kind: OverlayKind): Overlay => {
	overlaySizes ??= JSON.parse(fs.readFileSync(new URL("../assets/devices.json", import.meta.url), "utf8"));
	const overlay = overlaySizes?.[OVERLAY_FILE[kind]];
	if (!overlay) {
		throw new Error(`assets/devices.json has no "${OVERLAY_FILE[kind]}"; run image-gen-tools:cut-devices.`);
	}
	return overlay;
};

/** The device width whose frame is `height` tall around a screenshot of `aspect` (height / width). Overlays have a fixed shape. */
export const widthForHeight = (kind: DeviceKind, aspect: number, height: number): number => {
	if (kind === "tablet" || kind === "punch") {
		const c = padShare(kind);
		return height / ((1 - 2 * c) * aspect + 2 * c);
	}
	const { h, w } = overlayOf(kind);
	return (height * w) / h;
};

const overlayUris = new Map<string, string>();
const overlayUri = (file: string): string => {
	let uri = overlayUris.get(file);
	if (!uri) {
		uri = `data:image/png;base64,${fs.readFileSync(new URL(`../assets/${file}`, import.meta.url)).toString("base64")}`;
		overlayUris.set(file, uri);
	}
	return uri;
};

const maskUri = (name: string): string => overlayUri(`${name}-screen.png`);

/** How far the screenshot reaches past the screen box (overlay pixels), under the frame's edge, so no sliver of page shows. */
const BLEED = 4;

const overlayFrame = (src: string, frame: DeviceFrame & { kind: OverlayKind }): string => {
	const { width: w, tiltDeg: tilt, left, top } = frame;
	const o = overlayOf(frame.kind);
	const name = OVERLAY_FILE[frame.kind];
	const h = (w * o.h) / o.w;
	const pct = (v: number, of: number): string => `${(100 * v) / of}%`;
	return `<div style="position:absolute;left:${left}px;top:${top}px;width:${w}px;height:${h}px;transform:rotate(${tilt}deg);transform-origin:50% 50%;z-index:${frame.zIndex ?? 3};filter:drop-shadow(0 ${w * 0.05}px ${w * 0.07}px rgba(0,0,0,0.32))">
		<div style="position:absolute;inset:0;-webkit-mask:url(${maskUri(name)}) 0 0/100% 100%;mask:url(${maskUri(name)}) 0 0/100% 100%">
			<img src="${src}" alt="" style="position:absolute;left:${pct(o.hole.x - BLEED, o.w)};top:${pct(o.hole.y - BLEED, o.h)};width:${pct(o.hole.w + 2 * BLEED, o.w)};height:${pct(o.hole.h + 2 * BLEED, o.h)};object-fit:cover;object-position:top center" />
		</div>
		<img src="${overlayUri(`${name}.png`)}" alt="" style="position:absolute;inset:0;width:100%;height:100%" />
	</div>`;
};

const PUNCH = (k: number): string =>
	`<div style="position:absolute;left:50%;top:${14 * k}px;width:${14 * k}px;height:${14 * k}px;margin-left:${-7 * k}px;border-radius:50%;background:#0A0D0F"></div>`;
const TABLET_CAMERA = (k: number, pad: number): string =>
	`<div style="position:absolute;left:50%;top:${pad / 2 - 4 * k}px;width:${8 * k}px;height:${8 * k}px;margin-left:${-4 * k}px;border-radius:50%;background:#0A0D0F;box-shadow:0 0 0 ${k}px #2A2F33"></div>`;

export const deviceFrame = (src: string, frame: DeviceFrame): string => {
	if (frame.kind !== "tablet" && frame.kind !== "punch") {
		return overlayFrame(src, { ...frame, kind: frame.kind });
	}
	const { kind, width: w, tiltDeg: tilt, left, top } = frame;
	const tablet = kind === "tablet";
	const k = w / (tablet ? 760 : 320);
	const pad = padShare(kind) * w;
	const h = Math.round((w - 2 * pad) * frame.aspect + 2 * pad);
	const camera = tablet ? TABLET_CAMERA(k, pad) : PUNCH(k);

	return `<div style="position:absolute;left:${left}px;top:${top}px;width:${w}px;height:${h}px;transform:rotate(${tilt}deg);transform-origin:50% 50%;z-index:${frame.zIndex ?? 3};box-sizing:border-box;padding:${pad}px;border-radius:${(tablet ? 56 : 54) * k}px;background:#11171A;box-shadow:0 0 0 ${(tablet ? 3 : 2) * k}px #8C8B87,0 ${(tablet ? 50 : 30) * k}px ${(tablet ? 110 : 70) * k}px rgba(0,0,0,0.32)">
		${tablet ? camera : ""}<div style="position:relative;width:100%;height:100%;border-radius:${(tablet ? 40 : 45) * k}px;overflow:hidden;background:#F5F5F5">
			${tablet ? "" : camera}<img src="${src}" alt="" style="display:block;width:100%;height:100%;object-fit:cover;object-position:top center" />
		</div>
	</div>`;
};
