/** The brand banner the Play feature graphic and the website share card both use: lockup and headline left, two phones right. */
import type { Context } from "./context.ts";
import { deviceFrame } from "./device-frame.ts";
import { documentHead, ground, lockup, titleHtml } from "./store-design.ts";

/** Everything below is laid out for a 1024 px wide banner and scaled by `width / 1024`. */
const BASE_WIDTH = 1024;

export type Banner = {
	/** Height over width of the captures, so the phones fit them uncropped. */
	readonly aspect: number;
	/** The screen on the dark device behind. */
	readonly back: string;
	readonly front: string;
	readonly height: number;
	/** The app icon that reads on the dark ground. */
	readonly logoSrc: string;
	readonly title: string;
	readonly width: number;
};

/** `front` is the light-theme screen in front; `back` the dark-theme one behind it. Both are PNG data URIs. */
export const bannerDocument = (ctx: Context, banner: Banner): string => {
	const { aspect, back, front, height, logoSrc, title, width } = banner;
	const k = width / BASE_WIDTH;
	const colors = ctx.brand.palette.dark;
	const phone = (src: string, left: number, top: number, tiltDeg: number, zIndex: number): string =>
		deviceFrame(src, { aspect, kind: "iphone", left: left * k, tiltDeg, top: top * k, width: 190 * k, zIndex });

	return `<!doctype html><html><head>${documentHead(ctx, { h: height, w: width }, colors.background)}</head><body>
<div style="position:absolute;inset:0;background:${ground(ctx, "dark")}"></div>
<div style="position:absolute;left:${64 * k}px;top:50%;transform:translateY(-50%);width:${470 * k}px;z-index:5">
	${lockup(ctx, logoSrc, "dark", { gap: 14 * k, icon: 44 * k, radius: 10 * k, text: 26 * k })}
	<h1 style="margin-top:${24 * k}px;font-size:${42 * k}px;line-height:1.06;font-weight:700;letter-spacing:-0.025em;color:${colors.text}">${titleHtml(ctx, title, "dark")}</h1>
</div>
${phone(back, 785, 110, 6, 3)}
${phone(front, 605, 150, -6, 4)}
</body></html>`;
};
