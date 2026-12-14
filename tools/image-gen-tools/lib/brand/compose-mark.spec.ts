import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { composeMarkKotlin, composeMarkOptions } from "./compose-mark.ts";

const fixture = (name: string): string => fs.readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8");

describe("composeMarkKotlin", () => {
	it("builds a two-role vector with an ink and an accent parameter", async () => {
		const kotlin = composeMarkKotlin({ mark: fixture("two-roles.svg"), name: "twoRolesMark", package: "com.example.ui" });
		expect(kotlin).toContain("fun twoRolesMark(\n    ink: Color,\n    accent: Color,\n): ImageVector =");
		expect(kotlin).not.toContain("PathFillType");
		await expect(kotlin).toMatchFileSnapshot("__snapshots__/two-roles.kt");
	});

	it("builds a four-role vector with an even-odd shape", async () => {
		const kotlin = composeMarkKotlin({ mark: fixture("four-roles.svg"), name: "fourRolesMark", package: "com.example.ui" });
		expect(kotlin).toContain("    tertiary: Color,\n");
		expect(kotlin).toContain("path(fill = SolidColor(ink), pathFillType = PathFillType.EvenOdd) {");
		await expect(kotlin).toMatchFileSnapshot("__snapshots__/four-roles.kt");
	});

	it("rejects a fill that is not a placeholder", () => {
		expect(() => composeMarkKotlin({ mark: fixture("unnamed-placeholder.svg"), name: "xMark", package: "com.example.ui" })).toThrow(
			'a <rect> is filled with "#123456", which is not a placeholder'
		);
	});

	it("only accepts a Kotlin function name, a package and a .kt file", () => {
		const valid = { name: "brandMark", out: "app/src/main/java/com/example/ui/BrandMark.kt", package: "com.example.ui" };
		expect(composeMarkOptions.safeParse(valid).success).toBe(true);
		expect(composeMarkOptions.safeParse({ ...valid, name: "BrandMark" }).success).toBe(false);
		expect(composeMarkOptions.safeParse({ ...valid, package: "Com.Example" }).success).toBe(false);
		expect(composeMarkOptions.safeParse({ ...valid, out: "BrandMark.java" }).success).toBe(false);
	});
});
