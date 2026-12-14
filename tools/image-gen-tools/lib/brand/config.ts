/**
 * What each consumer asks of `pnpm brand`: a `brand.config.json` next to the app or library that needs brand files. The
 * brand itself (name, mark, font, colours) lives once in docs/brand/brand.config.json.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { bannerOptions } from "./banner.ts";
import { composeMarkOptions } from "./compose-mark.ts";
import { flutterMarkOptions } from "./flutter-mark.ts";
import { BRAND_DIR } from "./identity.ts";
import { shareCardOptions } from "./share-card.ts";

const dir = z.strictObject({ dir: z.string().min(1) });
const out = z.strictObject({ out: z.string().min(1) });

export const consumerSchema = z.strictObject({
	targets: z.strictObject({
		apiDocs: out.optional(),
		banner: z.union([bannerOptions, z.array(bannerOptions).min(1)]).optional(),
		composeMark: composeMarkOptions.optional(),
		favicons: dir.optional(),
		flutter: z.strictObject({ config: z.string().min(1) }).optional(),
		flutterMark: flutterMarkOptions.optional(),
		react: out.optional(),
		shareCard: shareCardOptions.optional(),
		storybook: dir.optional(),
	}),
});
export type Consumer = { readonly config: z.infer<typeof consumerSchema>; readonly dir: string };

const SKIP = new Set(["node_modules", "dist", "build", "coverage", "out-tsc", "ios", "android", "LOCAL_INFRA", "slop-auditor"]);
const FILE = "brand.config.json";
const MAX_DEPTH = 4;

/** Every folder with a brand.config.json, except the brand's own. */
export const findConsumers = (repoRoot: string): readonly Consumer[] => {
	const found: Consumer[] = [];
	const walk = (dirPath: string, depth: number): void => {
		for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
			if (entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith(".") && depth < MAX_DEPTH) {
				walk(path.join(dirPath, entry.name), depth + 1);
			} else if (entry.name === FILE && path.relative(repoRoot, dirPath) !== BRAND_DIR) {
				const file = path.join(dirPath, FILE);
				const parsed = consumerSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
				if (!parsed.success) {
					throw new Error(`${path.relative(repoRoot, file)}: ${parsed.error.message}`);
				}
				found.push({ config: parsed.data, dir: dirPath });
			}
		}
	};
	walk(repoRoot, 0);
	return found.sort((a, b) => a.dir.localeCompare(b.dir));
};
