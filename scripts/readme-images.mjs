// Rebuilds docs/images/*.png from the pages in docs/images/src, in light and dark. Run with `pnpm readme:images`.
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import sharp from 'sharp'

const out = fileURLToPath(new URL('../docs/images/', import.meta.url))
const pages = { flow: 400, hero: 500, screens: 480 }

const browser = await chromium.launch()
try {
  for (const [name, height] of Object.entries(pages)) {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { height, width: 1000 } })
      await page.goto(`file://${out}src/${name}.html${theme === 'dark' ? '#dark' : ''}`)
      await page.evaluate(() => document.fonts.ready)
      await sharp(await page.screenshot()).removeAlpha().png({ compressionLevel: 9 }).toFile(`${out}${name}-${theme}.png`)
      await page.close()
      console.log(`wrote docs/images/${name}-${theme}.png`)
    }
  }
} finally {
  await browser.close()
}
