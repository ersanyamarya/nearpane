/** The YouTube channel banner: lockup and headline in the centre, two phones at the edges. */
import type { Context } from "./context.ts";
import { deviceFrame } from "./device-frame.ts";
import { documentHead, ground, lockup, titleHtml } from "./store-design.ts";

/** Drawn at 1024x576 and rendered at 2x, so the file is YouTube's recommended 2048x1152. */
export const BANNER = { h: 576, scale: 2, w: 1024 } as const;

export type YoutubeBanner = {
	/** Height over width of the captures, so the phones fit them uncropped. */
	readonly aspect: number;
	/** The screen on the dark phone at the right. */
	readonly back: string;
	/** The screen on the light phone at the left. */
	readonly front: string;
	/** The app icon that reads on the dark ground. */
	readonly logoSrc: string;
	readonly title: string;
};

/**
 * Only the centre 1235x338 px of the banner shows on phones, so the lockup and headline sit inside it (603x165 at this
 * size). The phones at the edges show on TV and desktop only.
 */
export const youtubeBannerDocument = (ctx: Context, banner: YoutubeBanner): string => {
	const colors = ctx.brand.palette.dark;
	const phone = (src: string, left: number, tiltDeg: number, zIndex: number): string =>
		deviceFrame(src, { aspect: banner.aspect, kind: "iphone", left, tiltDeg, top: 80, width: 200, zIndex });

	return `<!doctype html><html><head>${documentHead(ctx, BANNER, colors.background)}</head><body>
<div style="position:absolute;inset:0;background:${ground(ctx, "dark")}"></div>
${phone(banner.back, 800, 6, 3)}
${phone(banner.front, 24, -6, 4)}
<div style="position:absolute;left:203px;top:203px;width:618px;height:169px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;z-index:5">
	${lockup(ctx, banner.logoSrc, "dark", { gap: 14, icon: 44, radius: 10, text: 24 })}
	<h1 style="margin-top:20px;font-size:44px;line-height:1.08;font-weight:700;letter-spacing:-0.025em;color:${colors.text}">${titleHtml(ctx, banner.title, "dark")}</h1>
</div>
</body></html>`;
};
