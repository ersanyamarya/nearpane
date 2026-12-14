import { describe, expect, it } from "vitest";
import { formatNumber, markGeometry, parsePathData } from "./mark-paths.ts";

describe("parsePathData", () => {
	it("makes relative, horizontal and vertical commands absolute lines", () => {
		expect(parsePathData("m1 2h3v4l-1-1z")).toEqual([
			{ type: "M", x: 1, y: 2 },
			{ type: "L", x: 4, y: 2 },
			{ type: "L", x: 4, y: 6 },
			{ type: "L", x: 3, y: 5 },
			{ type: "Z" },
		]);
	});

	it("reads packed arc flags and turns a half circle into two quarter cubics that end on the arc", () => {
		const commands = parsePathData("M0 0a1 1 0 011 1a1 1 0 01-1 1");
		expect(commands.map((c) => c.type)).toEqual(["M", "C", "C"]);
		const last = commands.at(-1);
		expect(last?.type === "C" && [last.x, last.y]).toEqual([0, 2]);
		const [, first] = commands;
		// A quarter circle of radius 1 from (0,0) to (1,1) around (0,1): its first control point is k = 0.5523 along +x.
		expect(first?.type === "C" && Number(first.x1.toFixed(4))).toBe(0.5523);
	});

	it("starts a new subpath at the last move after a close", () => {
		expect(parsePathData("M5 5h1z l1 0").slice(-2)).toEqual([
			{ type: "M", x: 5, y: 5 },
			{ type: "L", x: 6, y: 5 },
		]);
	});

	it("rejects malformed data", () => {
		expect(() => parsePathData("M0 0 L1")).toThrow("malformed number");
	});
});

describe("markGeometry", () => {
	it("applies group transforms and moves the viewBox origin to zero", () => {
		const geometry = markGeometry(
			'<svg viewBox="10 10 20 20"><g transform="translate(20 20) rotate(90)"><rect fill="#FF0000" height="2" width="4" x="0" y="0"/></g></svg>'
		);
		const [move] = geometry.shapes[0]?.commands ?? [];
		expect(geometry.roles).toEqual(["accent"]);
		expect(move).toEqual({ type: "M", x: 10, y: 10 });
		const corner = geometry.shapes[0]?.commands[1];
		expect(corner?.type === "L" && [Number(corner.x.toFixed(6)), corner.y]).toEqual([10, 14]);
	});

	it("skips unfilled shapes and inherits fills and fill rules from groups", () => {
		const geometry = markGeometry(
			'<svg viewBox="0 0 8 8"><g fill="#0000FF" fill-rule="evenodd"><circle cx="4" cy="4" r="2"/><rect fill="none" height="1" width="1"/></g></svg>'
		);
		expect(geometry.shapes).toHaveLength(1);
		expect(geometry.shapes[0]?.evenOdd).toBe(true);
		expect(geometry.roles).toEqual(["secondary"]);
	});

	it("rejects a fill set in a style, which the other targets would not recolour", () => {
		expect(() => markGeometry('<svg viewBox="0 0 8 8"><rect height="1" style="fill: #000" width="1"/></svg>')).toThrow(
			"use the fill and fill-rule attributes"
		);
	});

	it("rejects elements it cannot draw", () => {
		expect(() => markGeometry('<svg viewBox="0 0 8 8"><text>hi</text></svg>')).toThrow("<text> is not supported");
	});
});

describe("formatNumber", () => {
	it("rounds, trims zeros and never prints a negative zero", () => {
		expect(formatNumber(1.234_56, 3)).toBe("1.235");
		expect(formatNumber(2, 3)).toBe("2");
		expect(formatNumber(-0.0001, 3)).toBe("0");
	});
});
