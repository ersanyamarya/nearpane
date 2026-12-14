import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { flutterMarkDart, flutterMarkOptions } from "./flutter-mark.ts";

const fixture = (name: string): string => fs.readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8");

describe("flutterMarkDart", () => {
	it("draws a two-role mark with an ink and an accent parameter", async () => {
		const dart = flutterMarkDart({ label: "Two Roles", mark: fixture("two-roles.svg"), name: "TwoRolesMark" });
		expect(dart).toContain("required this.ink,\n    required this.accent,");
		expect(dart).not.toContain("secondary");
		await expect(dart).toMatchFileSnapshot("__snapshots__/two-roles.g.dart");
	});

	it("draws a four-role mark, an even-odd shape and a label with an apostrophe", async () => {
		const dart = flutterMarkDart({ label: "Gentleman's Mark", mark: fixture("four-roles.svg"), name: "FourRolesMark" });
		expect(dart).toContain("final Color tertiary;");
		expect(dart).toContain("..fillType = PathFillType.evenOdd");
		expect(dart).toContain(`label: "Gentleman's Mark",`);
		await expect(dart).toMatchFileSnapshot("__snapshots__/four-roles.g.dart");
	});

	it("puts a short constructor on one line, as dart format does", () => {
		const mark = '<svg viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>';
		expect(flutterMarkDart({ label: "A", mark, name: "A" })).toContain(
			"  const A({required this.ink, super.key, this.size = 24});\n"
		);
	});

	it("rejects a fill that is not a placeholder", () => {
		expect(() => flutterMarkDart({ label: "X", mark: fixture("unnamed-placeholder.svg"), name: "XMark" })).toThrow(
			'a <rect> is filled with "#123456", which is not a placeholder'
		);
	});

	it("only accepts a Dart class name and a .g.dart file", () => {
		expect(flutterMarkOptions.safeParse({ name: "brandMark", out: "lib/brand_mark.g.dart" }).success).toBe(false);
		expect(flutterMarkOptions.safeParse({ name: "BrandMark", out: "lib/brand_mark.dart" }).success).toBe(false);
		expect(flutterMarkOptions.safeParse({ name: "BrandMark", out: "lib/brand_mark.g.dart" }).success).toBe(true);
	});
});
