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
  fontsHref: 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@700&display=swap',
  fontMono: "'JetBrains Mono', Menlo, monospace",
  wordmark: 'nearpane',
};

const here = path.dirname(fileURLToPath(import.meta.url));
export const LOGO_SVG = path.resolve(here, '../../../docs/assets/logo.svg');

/** The SVG's inner markup, so it can be embedded in another page at any size. */
export const markInner = (): string => {
  const svg = fs.readFileSync(LOGO_SVG, 'utf8');
  const inner = svg.match(/<svg[^>]*>([\s\S]*)<\/svg>/);
  if (!inner) throw new Error(`No <svg> element found in ${LOGO_SVG}`);
  return inner[1].trim();
};
