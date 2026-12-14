/**
 * A 1200x630 share card: the lockup, an eyebrow, a headline and a footer on the dark ground, in the token colours and the
 * bundled fonts named by the `sans` and `mono` tokens. The lockup is the brand's own, drawn from docs/brand/mark.svg.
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

export const shareCardOptions = z.strictObject({
	address: z.string(),
	eyebrow: z.string(),
	facts: z.string(),
	headline: z.string(),
	out: z.string(),
});
export type ShareCardOptions = z.infer<typeof shareCardOptions>;

const SIZE = { height: 630, scale: 2, width: 1200 };

export const shareCardPng = async (args: {
	readonly identity: Identity;
	readonly lockup: Lockup;
	readonly options: ShareCardOptions;
	readonly repoRoot: string;
}): Promise<Buffer> => {
	const { identity, lockup, options, repoRoot } = args;
	const sans = tokenFont(repoRoot, "sans");
	const mono = tokenFont(repoRoot, "mono");
	const tokens = JSON.parse(fs.readFileSync(path.join(repoRoot, "ui-libs/design-tokens/src/tokens.json"), "utf8")) as {
		color: { dark: Record<string, string> };
	};
	const { border, textSecondary } = tokens.color.dark;
	const { accent, background, ink } = identity.dark;
	const html = `<!doctype html><meta charset="utf-8"><style>
${sans.css}
${mono.css}
*{margin:0;box-sizing:border-box}
body{width:${SIZE.width}px;height:${SIZE.height}px;overflow:hidden;background:${background};color:${ink};font-family:"${sans.family}",sans-serif;
	position:relative;padding:72px 80px;display:flex;flex-direction:column;justify-content:space-between}
.grid{position:absolute;inset:0;background-image:linear-gradient(${border} 1px,transparent 1px),linear-gradient(90deg,${border} 1px,transparent 1px);
	background-size:44px 44px;opacity:.35;mask-image:radial-gradient(ellipse at 30% 40%,#000 10%,transparent 75%)}
.glow{position:absolute;width:760px;height:760px;left:-180px;top:-260px;background:radial-gradient(circle,color-mix(in oklab,${accent} 22%,transparent),transparent 65%)}
.lockup,.message,.foot{position:relative}
.lockup svg{height:96px;width:auto;margin-left:-8px}
.signal{color:${accent}}
.eyebrow{font-family:"${mono.family}",monospace;font-weight:500;font-size:22px;letter-spacing:.2em;text-transform:uppercase;color:${accent};margin-bottom:22px}
.headline{font-weight:700;font-size:92px;line-height:1.02;letter-spacing:-.035em;max-width:980px;text-wrap:balance}
.foot{display:flex;justify-content:space-between;font-family:"${mono.family}",monospace;font-weight:500;font-size:21px;white-space:nowrap;gap:40px;color:${textSecondary}}
</style>
<div class="grid"></div><div class="glow"></div>
<div class="lockup">${lockupInline(lockup, identity.dark)}</div>
<div class="message"><p class="eyebrow">${options.eyebrow}</p><h1 class="headline">${options.headline}</h1></div>
<div class="foot"><span>${options.facts}</span><span class="signal">${options.address}</span></div>`;
	const png = await withRenderer(SIZE, (render) => render(html));
	return await sharp(png).resize(SIZE.width, SIZE.height, { kernel: "lanczos3" }).png({ compressionLevel: 9 }).toBuffer();
};
