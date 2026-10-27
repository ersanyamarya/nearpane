/**
 * Renders HTML to PNG files with headless Chromium. Shared by every Android asset.
 * Waits for webfonts before each screenshot so the wordmark never falls back to a
 * system font.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chromium } from 'playwright-core';

export type Job = {
  /** Output path, relative to the destination root passed to renderAll. */
  readonly file: string;
  readonly width: number;
  readonly height: number;
  /** Body markup. Transparent background unless the markup sets one. */
  readonly body: string;
  /** Pixel density. Use 1 for files Android scales itself (nodpi, mipmap). */
  readonly scale?: number;
};

export const page = (body: string, fontsHref: string): string => `<!doctype html>
<html><head><meta charset="utf-8">
${fontsHref ? `<link rel="stylesheet" href="${fontsHref}">` : ''}
<style>html,body{margin:0;background:transparent}</style></head>
<body>${body}</body></html>`;

export const renderAll = async (jobs: readonly Job[], root: string, fontsHref: string): Promise<void> => {
  const browser = await chromium.launch();
  try {
    for (const job of jobs) {
      const target = path.join(root, job.file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const context = await browser.newContext({
        viewport: { width: job.width, height: job.height },
        deviceScaleFactor: job.scale ?? 1,
      });
      const tab = await context.newPage();
      await tab.setContent(page(job.body, fontsHref), { waitUntil: 'load' });
      await tab.evaluate(() => document.fonts.ready);
      await tab.screenshot({ path: target, omitBackground: true, clip: { x: 0, y: 0, width: job.width, height: job.height } });
      await context.close();
      console.log(`wrote ${path.relative(root, target)} (${job.width}x${job.height})`);
    }
  } finally {
    await browser.close();
  }
};
