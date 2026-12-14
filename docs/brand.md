# Nearpane Brand

Nearpane turns an Android phone, tablet, or TV into a wireless display for your Mac. The brand should feel bold, friendly, and immediate: it is the screen that shows up when you need it.

## Name and tagline

- **Name:** Nearpane (written lowercase as `nearpane` in the wordmark, capitalized in running text)
- **Tagline:** Your Mac, on any Android screen
- **One-line description:** A wireless AirPlay receiver for Android phones, tablets, and TV.

## Logo

The mark is two overlapping rounded screens: a yellow screen behind and a mint screen in front, both outlined in ink. It reads as one screen mirroring to another.

- **Source file:** [`docs/brand/mark.svg`](brand/mark.svg), the one hand-made logo file. It has three colours as flat fills (the outline is a filled shape, not a stroke): the yellow screen is the accent, the mint screen the secondary and the outline the tertiary, named in [`brand.config.json`](brand/brand.config.json) and coloured by `ui-libs/design-tokens/src/tokens.json`.
- **Generated:** `pnpm brand` writes `docs/brand/logo.svg`, `lockup.svg` and `wordmark.svg`, the TV banner and the Play feature graphic (the `banner` target in the root `brand.config.json`), and `scripts/export-android-assets.mjs` writes the launcher icons, the splash images and the Play icon. Never edit those files or keep another copy of the logo.
- **Canvas:** cropped tight to the artwork, `viewBox="32 32 192 192"`, no background.
- **Corner radius:** 32 units on a 256 grid for the outline's outer edge (the outline is 16 units thick).
- **Clear space:** keep at least 25% of the mark's width free on every side.
- **Minimum size:** 32px. Below that, use the mark alone without the wordmark, and check that the 16-unit outline still reads.

### Wordmark

The wordmark is `nearpane` in JetBrains Mono Bold, lowercase, with tight letter spacing (`-0.02em`). Place it to the right of the mark, vertically centered, with a gap of about one screen-corner radius.

### Usage

Do:
- Use the mark on white, ivory, or ink backgrounds.
- Keep the two-tone order: yellow behind, mint in front.

Don't:
- Recolor the screens or swap their order.
- Rotate, skew, or add effects such as shadows or gradients.
- Stretch the mark or place it on busy photos.
- Remove the ink outlines.

## Color

| Role | Name | Hex | Use |
| --- | --- | --- | --- |
| Primary | Mint | `#2BD9A0` | Front screen, highlights, the main brand color |
| Accent | Yellow | `#FFD60A` | Back screen, calls to action, focus accents |
| Ink | Ink | `#111111` | Outlines, body text, dark surfaces |
| Base | White | `#FFFFFF` | Light backgrounds and text on ink |
| Support | Muted | `#5E5E5E` | Secondary text and captions on White only (it is 2.9:1 on Ink) |
| Support on dark | Muted on dark | `#A8A8A8` | Secondary text on Ink; 7.9:1 against `#111111` (AA needs 4.5:1) |

Use mint and yellow together sparingly. Give each screen one job, and keep ink for text and outlines.

## Typography

- **Display and wordmark:** JetBrains Mono, 700
- **Body:** JetBrains Mono, 400
- **Fallback stack:** `'JetBrains Mono', ui-monospace, Menlo, monospace`

The monospace choice signals a technical, precise product. Keep headings short and direct.

## Voice

- **Direct:** say what the app does in the first sentence.
- **Confident:** no hedging, no filler.
- **Friendly:** plain words, a little warmth, never cute.

Examples:
- Good: "Mirror your Mac to any Android phone, tablet, or TV on the same Wi-Fi."
- Avoid: "Oops! Something went wrong with your awesome connection."

## Android app

- The launcher icon uses the mark on an ink background, or on mint, with the mark centered and at least 25% clear space around it.
- The TV banner pairs the mark with the wordmark on ink, with the tagline in muted text below.
