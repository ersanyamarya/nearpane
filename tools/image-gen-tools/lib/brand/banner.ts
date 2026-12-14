/**
 * A banner: the lockup (the mark and the name) on the brand's ground, with an optional eyebrow above it and an optional tagline
 * below, at any size. It is how a TV banner, a store feature graphic or a social header gets its secondary text without a
 * hand-made image. Colours and fonts come from the tokens: the eyebrow is the accent in the mono font, the tagline the secondary
 * text colour. The size of every element follows the banner's height.
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { withRenderer } from "../render.ts";
import type { Identity } from "./identity.ts";
import { tokenFont } from "./identity.ts";
import type { Lockup } from "./lockup.ts";
import { lockupInline } from "./lockup.ts";

export const bannerOptions = z.strictObject({
	eyebrow: z.string().min(1).optional(),
	height: z.number().int().positive(),
	layout: z.enum(["centre", "left"]).default("centre"),
	out: z.string().min(1),
	/** The lockup's height as a share of the banner's (0.3 by default); the text keeps its size. */
	size: z.number().min(0.1).max(0.8).default(0.3),
	tagline: z.string().min(1).optional(),
	tone: z.enum(["dark", "light"]).default("dark"),
	width: z.number().int().positive(),
});
export type BannerOptions = z.infer<typeof bannerOptions>;

/** Rendered at twice the size and scaled down, so the edges are smooth. */
const SCALE = 2;
const MAX_LOCKUP_WIDTH = 0.84;
const EYEBROW_SHARE = 0.055;
const TAGLINE_SHARE = 0.06;
const GAP_SHARE = 0.05;
const PADDING_SHARE = 0.09;

const escapeHtml = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const bannerPng = async (args: {
	readonly identity: Identity;
	readonly lockup: Lockup;
	readonly options: BannerOptions;
	readonly repoRoot: string;
}): Promise<Buffer> => {
	const { identity, lockup, options, repoRoot } = args;
	const { height, layout, size, tone, width } = options;
	// The tagline and eyebrow use the mono font and the rest the sans one; a brand with only one of them uses it for both.
	const fontOr = (key: string, fallback: string): ReturnType<typeof tokenFont> => {
		try {
			return tokenFont(repoRoot, key);
		} catch {
			return tokenFont(repoRoot, fallback);
		}
	};
	const sans = fontOr("sans", "mono");
	const mono = fontOr("mono", "sans");
	const tokens = JSON.parse(fs.readFileSync(path.join(repoRoot, "ui-libs/design-tokens/src/tokens.json"), "utf8")) as {
		color: Record<"dark" | "light", Record<string, string>>;
	};
	const palette = identity[tone];
	const muted = tokens.color[tone].textSecondary ?? tokens.color[tone].text ?? palette.ink;
	const lockupHeight = Math.min(height * size, (width * MAX_LOCKUP_WIDTH * lockup.height) / lockup.width);
	const gap = height * GAP_SHARE;
	const align = layout === "left" ? "flex-start" : "center";
	const text = (className: string, content: string | undefined): string =>
		content ? `<p class="${className}">${escapeHtml(content)}</p>` : "";
	const html = `<!doctype html><meta charset="utf-8"><style>
${sans.css}
${mono.css}
*{margin:0;box-sizing:border-box}
body{width:${width}px;height:${height}px;overflow:hidden;background:${palette.background};display:flex;flex-direction:column;justify-content:center;
	align-items:${align};padding:0 ${width * PADDING_SHARE}px;text-align:${layout === "left" ? "left" : "center"}}
.lockup svg{height:${lockupHeight}px;width:auto;display:block}
p{font-family:"${mono.family}",monospace;font-weight:500;text-transform:uppercase;white-space:nowrap}
.eyebrow{font-size:${height * EYEBROW_SHARE}px;letter-spacing:.2em;color:${palette.accent};margin-bottom:${gap}px}
.tagline{font-size:${height * TAGLINE_SHARE}px;letter-spacing:.18em;color:${muted};margin-top:${gap}px}
</style>
${text("eyebrow", options.eyebrow)}<div class="lockup">${lockupInline(lockup, palette)}</div>${text("tagline", options.tagline)}`;
	const png = await withRenderer({ height, scale: SCALE, width }, (render) => render(html));
	return await sharp(png).resize(width, height, { kernel: "lanczos3" }).png({ compressionLevel: 9 }).toBuffer();
};
