/** The few opentype.js calls the brand generator uses (the package ships no types). */
declare module "opentype.js" {
	type Path = { toPathData: (options?: { decimalPlaces?: number; flipY?: boolean }) => string };
	type Glyph = { advanceWidth?: number; getPath: (x: number, y: number, fontSize: number) => Path };
	type Font = {
		charToGlyph: (char: string) => Glyph;
		getKerningValue: (left: Glyph, right: Glyph) => number;
		unitsPerEm: number;
	};
	const opentype: { parse: (buffer: ArrayBuffer) => Font };
	export default opentype;
}
