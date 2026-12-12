# Product

<!-- impeccable:product-schema 1 -->

> Answers in this file were inferred from `docs/brand.md`, `README.md`, `CLAUDE.md` and the fixes plan, not from an
> interview (the owner asked for unattended execution). Confirm or correct them when convenient.

## Platform

android

## Users
Mac owners who want a bigger or second screen. They sit on a couch or at a desk, 1 to 3 m from an Android TV or Google
TV (a D-pad remote, no mouse), or hold an Android phone or tablet. They are not technical and will not use adb.
The job: the picture and sound from their Mac show up on the Android screen with no setup.

## Product Purpose
Nearpane turns an Android TV, phone or tablet into a wireless display for a Mac, through AirPlay's screen mirroring and
extended-desktop protocol. Success: the user installs it once, then picks "Nearpane" in the Mac's Screen Mirroring
list and it works, every time, including after a reboot or a Wi-Fi drop.

## Positioning
Free, ad-free, tracking-free, GPL-3 receiver that makes any Android screen a Mac display. It uses only the local
network and no accounts.

## Operating Context
TV on the same Wi-Fi as the Mac. The TV is often idle for hours, the screen shows the idle state most of the time, and
the user never touches the TV remote except to rename the device. Testing needs the real TV (mDNS does not work
through an emulator's NAT).

## Capabilities and Constraints
- Plug and play: no PIN, password, pairing code or connection-approval prompt. The receiver is open by design.
- Nothing may require adb or hidden settings for normal use.
- 10-foot UI: D-pad focus must always be visible; text large and high contrast; no touch-only affordances.
- Video: H.264 via MediaCodec. Audio: AAC (ALAC unsupported). One Mac at a time; the newest connection takes over.
- minSdk 29. Kotlin, Compose for TV, NDK C (UxPlay core).

## Brand Commitments
`docs/brand.md` is binding: Mint `#2BD9A0`, Yellow `#FFD60A`, Ink `#111111`, White, JetBrains Mono, the two-screen mark
(yellow behind, mint in front), lowercase `nearpane` wordmark. Voice: direct, confident, friendly; never "Oops".
Muted `#5E5E5E` is only for White backgrounds; on Ink use `MutedOnDark`.

## Evidence on Hand
Logo and store assets in `docs/assets/`, app art in `art/`. No user research, testimonials or analytics exist; do not
invent any.

## Product Principles
1. It just works: every state of the app says what is happening and what to do next.
2. The picture is the product: the UI recedes while mirroring and stays out of the way when idle.
3. Quiet by default: a calm idle screen, no nags, no accounts.
4. Built for the couch: large type, high contrast, visible focus, few controls.

## Accessibility & Inclusion
WCAG AA contrast (4.5:1 body) on every surface; visible focus indicators; content descriptions and live regions for
status; respect the system animation scale; touch targets of at least 48dp on phones.
