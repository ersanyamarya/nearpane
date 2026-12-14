/**
 * The brand mark (docs/brand/mark.svg) is flat: black for the shape and #FF0000 for the accent band, and optionally #0000FF for a
 * secondary colour and #00FF00 for a tertiary one. Every image, component and file made from it swaps those placeholder fills, so
 * there is one drawing and no copies. A secondary or tertiary placeholder needs its token name in brand.config.json.
 */
const BLACK_FILL = /fill="(?:black|#000(?:000)?)"/giu;
const RED_FILL = /fill="(?:red|#f00|#ff0000)"/giu;
const BLUE_FILL = /fill="(?:blue|#00f|#0000ff)"/giu;
const GREEN_FILL = /fill="(?:lime|#0f0|#00ff00)"/giu;
const HAS_BLUE_FILL = /fill="(?:blue|#00f|#0000ff)"/iu;
const HAS_GREEN_FILL = /fill="(?:lime|#0f0|#00ff00)"/iu;
const SVG_OPEN = /<svg[^>]*>/u;
const SVG_SIZE_ATTRS = /\s(?:width|height)="[^"]*"/gu;
const SVG_BODY = /<svg[^>]*>(?<body>[\s\S]*)<\/svg>/u;
const SVG_TITLE = /<title>[\s\S]*?<\/title>/u;
const VIEW_BOX = /viewBox="(?<box>[^"]+)"/u;

/** The colours a mark is painted with: ink and accent always, secondary and tertiary when the mark uses those placeholders. */
export type MarkColors = {
	readonly accent: string;
	readonly ink: string;
	readonly secondary?: string;
	readonly tertiary?: string;
};

/** Which optional placeholders a mark uses. */
export const usedRoles = (svg: string): { readonly secondary: boolean; readonly tertiary: boolean } => ({
	secondary: HAS_BLUE_FILL.test(svg),
	tertiary: HAS_GREEN_FILL.test(svg),
});

/**
 * Replaces the placeholder fills with whole attributes, such as `fill="#fff"` or `class="ink"`. The secondary and tertiary
 * placeholders are only replaced when a replacement is given.
 */
export const swapFills = (svg: string, ink: string, accent: string, secondary?: string, tertiary?: string): string => {
	const base = svg.replace(BLACK_FILL, ink).replace(RED_FILL, accent);
	const withSecondary = secondary ? base.replace(BLUE_FILL, secondary) : base;
	return tertiary ? withSecondary.replace(GREEN_FILL, tertiary) : withSecondary;
};

/** The mark with real colours and its fixed size dropped, so CSS can size it. */
export const recolor = (svg: string, colors: MarkColors): string =>
	swapFills(
		svg,
		`fill="${colors.ink}"`,
		`fill="${colors.accent}"`,
		colors.secondary && `fill="${colors.secondary}"`,
		colors.tertiary && `fill="${colors.tertiary}"`
	).replace(SVG_OPEN, (open) => open.replace(SVG_SIZE_ATTRS, ""));

/** docs/brand/logo.svg: the mark in the brand's light colours with plain fills and a default size, for systems that read no CSS. */
export const logoSvg = (svg: string, colors: MarkColors): string =>
	recolor(svg, colors).replace(SVG_OPEN, (open) => open.replace("<svg", '<svg height="512" width="512"'));

/** What sits inside the mark's `<svg>`, without its title. */
export const markBody = (svg: string): string => (SVG_BODY.exec(svg)?.[1] ?? "").replace(SVG_TITLE, "").trim();

export const markViewBox = (svg: string): string => VIEW_BOX.exec(svg)?.[1] ?? "0 0 96 96";
