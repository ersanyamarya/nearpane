/**
 * Generates every Android image asset from docs/assets/logo.svg.
 *
 *   cd scripts/image-gen-tools && npm run generate
 *
 * Writes into app/src/main/res. Filenames are lowercase, as Android requires.
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND, fontFaces, markInner } from './lib/brand.ts';
import { type Job, renderAll } from './lib/render.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const RES = path.resolve(here, '../../app/src/main/res');
const mark = (inner: string) => `<svg viewBox="32 32 192 192" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
const sized = (px: number, frac: number, inner: string, bg = 'transparent') =>
  `<div style="width:${px}px;height:${px}px;background:${bg};display:flex;align-items:center;justify-content:center">
     <div style="width:${Math.round(px * frac)}px;height:${Math.round(px * frac)}px">${mark(inner)}</div>
   </div>`;
const wordmark = (size: number) =>
  `<div style="font-family:${BRAND.fontMono};font-weight:700;font-size:${size}px;letter-spacing:-0.02em;color:#fff;line-height:1">${BRAND.wordmark}</div>`;

const inner = markInner();

// Launcher sizes per density: legacy icon (48, 72, 96, 144, 192) and adaptive foreground (108dp base).
const LEGACY: Record<string, number> = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
const FOREGROUND: Record<string, number> = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };

const jobs: Job[] = [
  ...Object.entries(LEGACY).map(([density, px]): Job => ({
    file: `mipmap-${density}/ic_launcher.png`, width: px, height: px, body: sized(px, 0.62, inner, BRAND.ink),
  })),
  ...Object.entries(FOREGROUND).map(([density, px]): Job => ({
    file: `mipmap-${density}/ic_launcher_foreground.png`, width: px, height: px, body: sized(px, 0.56, inner),
  })),
  {
    file: 'drawable-xhdpi/banner.png', width: 640, height: 360,
    body: `<div style="width:640px;height:360px;background:${BRAND.ink};display:flex;align-items:center;gap:28px;padding:0 64px;box-sizing:border-box">
      <div style="width:170px;height:170px;flex:none">${mark(inner)}</div>${wordmark(64)}</div>`,
  },
  {
    file: 'drawable-nodpi/splash_icon.png', width: 1152, height: 1152, body: sized(1152, 0.66, inner),
  },
  {
    file: 'drawable-nodpi/splash_screen.png', width: 1920, height: 1080,
    body: `<div style="width:1920px;height:1080px;background:${BRAND.ink};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:48px">
      <div style="width:300px;height:300px">${mark(inner)}</div>${wordmark(96)}</div>`,
  },
  {
    // Portrait phones and tablets. Android picks this over drawable-nodpi in portrait.
    file: 'drawable-port-nodpi/splash_screen.png', width: 1080, height: 1920,
    body: `<div style="width:1080px;height:1920px;background:${BRAND.ink};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:40px">
      <div style="width:360px;height:360px">${mark(inner)}</div>${wordmark(80)}</div>`,
  },
];

// Play Store listing assets. Not part of the app, so they go under docs/assets/store.
const STORE = path.resolve(here, '../../docs/assets/store');
const storeJobs: Job[] = [
  {
    file: 'play-icon-512.png', width: 512, height: 512, body: sized(512, 0.62, inner, BRAND.ink),
  },
  {
    file: 'feature-graphic-1024x500.png', width: 1024, height: 500,
    body: `<div style="width:1024px;height:500px;background:${BRAND.ink};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px">
      <div style="display:flex;align-items:center;gap:32px"><div style="width:150px;height:150px">${mark(inner)}</div>${wordmark(96)}</div>
      <div style="font-family:${BRAND.fontMono};font-size:28px;color:${BRAND.mint}">Your Mac, on any Android screen</div></div>`,
  },
];

await renderAll(jobs, RES, fontFaces());
await renderAll(storeJobs, STORE, fontFaces());
