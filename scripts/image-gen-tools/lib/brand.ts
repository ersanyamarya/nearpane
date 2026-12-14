/**
 * Brand tokens and the logo source. Keep these in sync with docs/brand.md.
 * The mark is read from docs/assets/logo.svg so the SVG stays the single source.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BRAND = {
  ink: '#111111',
  mint: '#2BD9A0',
  yellow: '#FFD60A',
  fontMono: "'JetBrains Mono', Menlo, monospace",
  wordmark: 'nearpane',
};

const here = path.dirname(fileURLToPath(import.meta.url));
/** The JetBrains Mono the app itself bundles (OFL), embedded as base64 so a render never reaches for a hosted font. */
const FONT_FILE = path.resolve(here, '../../../app/src/main/res/font/jetbrains_mono_bold.ttf');
export const fontFaces = (): string =>
  `@font-face{font-family:'JetBrains Mono';font-weight:700;src:url(data:font/ttf;base64,${fs.readFileSync(FONT_FILE).toString('base64')}) format('truetype')}`;

export const LOGO_SVG = path.resolve(here, '../../../docs/assets/logo.svg');

/** The SVG's inner markup, so it can be embedded in another page at any size. */
export const markInner = (): string => {
  const svg = fs.readFileSync(LOGO_SVG, 'utf8');
  const inner = svg.match(/<svg[^>]*>([\s\S]*)<\/svg>/);
  if (!inner) throw new Error(`No <svg> element found in ${LOGO_SVG}`);
  return inner[1].trim();
};
