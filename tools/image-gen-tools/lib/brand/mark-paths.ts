/**
 * The mark's shapes as plain path commands, for the targets that draw it in native code (`flutterMark`, `composeMark`). Every
 * `<path>`, `<rect>`, `<circle>`, `<ellipse>`, `<polygon>` and `<polyline>` becomes one shape of absolute move, line, cubic and
 * close commands: arcs and quadratics are turned into cubics, `<g>` transforms are applied, and the viewBox origin moves to
 * 0,0. Each shape's colour role comes from its placeholder fill (see mark.ts); any other fill is an error.
 */

export type Role = "accent" | "ink" | "secondary" | "tertiary";

export type Command =
	| {
			readonly type: "C";
			readonly x: number;
			readonly x1: number;
			readonly x2: number;
			readonly y: number;
			readonly y1: number;
			readonly y2: number;
	  }
	| { readonly type: "L"; readonly x: number; readonly y: number }
	| { readonly type: "M"; readonly x: number; readonly y: number }
	| { readonly type: "Z" };

export type Shape = {
	readonly commands: readonly Command[];
	/** `fill-rule="evenodd"`; otherwise the SVG default, non-zero. */
	readonly evenOdd: boolean;
	readonly role: Role;
};

export type MarkGeometry = {
	/** Decimal places that keep a coordinate within about a ten-thousandth of the mark's size. */
	readonly decimals: number;
	readonly height: number;
	/** The roles the shapes use, in the order ink, accent, secondary, tertiary. */
	readonly roles: readonly Role[];
	readonly shapes: readonly Shape[];
	readonly width: number;
};

/** An affine matrix [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f. */
type Matrix = readonly [number, number, number, number, number, number];

const ROLE_ORDER: readonly Role[] = ["ink", "accent", "secondary", "tertiary"];
const PLACEHOLDERS: Readonly<Record<string, Role>> = {
	"#000": "ink",
	"#0000ff": "secondary",
	"#000000": "ink",
	"#00f": "secondary",
	"#00ff00": "tertiary",
	"#0f0": "tertiary",
	"#f00": "accent",
	"#ff0000": "accent",
	black: "ink",
	blue: "secondary",
	lime: "tertiary",
	red: "accent",
};
const SHAPES = new Set(["circle", "ellipse", "path", "polygon", "polyline", "rect"]);
/** Elements that draw nothing a fill can colour, or only hold text for people. */
const IGNORED = new Set(["desc", "line", "svg", "title"]);

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const TEXT_ELEMENTS = /<(?<tag>title|desc)\b[^>]*>[\s\S]*?<\/\k<tag>>/gu;
const COMMENTS = /<!--[\s\S]*?-->/gu;
const TAG = /<(?<close>\/?)(?<name>[A-Za-z][\w:-]*)(?<attrs>[^>]*?)(?<self>\/?)>/gu;
const ATTR = /(?<key>[\w:-]+)\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)')/gu;
const TRANSFORM = /(?<fn>matrix|translate|scale|rotate|skewX|skewY)\s*\((?<args>[^)]*)\)/gu;
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/uy;
const SEPARATOR = /[\s,]*/uy;
const COMMAND = /[MmLlHhVvCcSsQqTtAaZz]/uy;
const FLAG = /[01]/uy;
const LIST_SPLIT = /[\s,]+/u;
const STYLE_FILL = /(?:^|;)\s*fill(?:-rule)?\s*:/u;

const multiply = (m: Matrix, n: Matrix): Matrix => [
	m[0] * n[0] + m[2] * n[1],
	m[1] * n[0] + m[3] * n[1],
	m[0] * n[2] + m[2] * n[3],
	m[1] * n[2] + m[3] * n[3],
	m[0] * n[4] + m[2] * n[5] + m[4],
	m[1] * n[4] + m[3] * n[5] + m[5],
];

const numbers = (text: string): number[] =>
	text
		.trim()
		.split(LIST_SPLIT)
		.filter(Boolean)
		.map((value) => {
			const parsed = Number(value);
			if (Number.isNaN(parsed)) {
				throw new Error(`mark.svg: "${text}" is not a list of numbers.`);
			}
			return parsed;
		});

const parseTransform = (text: string | undefined): Matrix => {
	let matrix = IDENTITY;
	for (const match of (text ?? "").matchAll(TRANSFORM)) {
		const [p = 0, q, r] = numbers(match.groups?.args ?? "");
		const rad = (p * Math.PI) / 180;
		const step: Record<string, () => Matrix> = {
			matrix: () => numbers(match.groups?.args ?? "") as unknown as Matrix,
			rotate: () => {
				const rotation: Matrix = [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0];
				const [cx = 0, cy = 0] = [q, r];
				return multiply(multiply([1, 0, 0, 1, cx, cy], rotation), [1, 0, 0, 1, -cx, -cy]);
			},
			scale: () => [p, 0, 0, q ?? p, 0, 0],
			skewX: () => [1, 0, Math.tan(rad), 1, 0, 0],
			skewY: () => [1, Math.tan(rad), 0, 1, 0, 0],
			translate: () => [1, 0, 0, 1, p, q ?? 0],
		};
		matrix = multiply(matrix, step[match.groups?.fn ?? "matrix"]?.() ?? IDENTITY);
	}
	return matrix;
};

/** One elliptical arc as cubic segments of at most a quarter turn each (the SVG spec's endpoint-to-centre conversion). */
const arcToCubics = (args: {
	readonly from: readonly [number, number];
	readonly largeArc: boolean;
	readonly radii: readonly [number, number];
	readonly rotation: number;
	readonly sweep: boolean;
	readonly to: readonly [number, number];
}): Command[] => {
	const [x1, y1] = args.from;
	const [x2, y2] = args.to;
	let [rx, ry] = args.radii.map(Math.abs) as [number, number];
	if (x1 === x2 && y1 === y2) {
		return [];
	}
	if (rx === 0 || ry === 0) {
		return [{ type: "L", x: x2, y: y2 }];
	}
	const phi = (args.rotation * Math.PI) / 180;
	const cos = Math.cos(phi);
	const sin = Math.sin(phi);
	const dx = (x1 - x2) / 2;
	const dy = (y1 - y2) / 2;
	const x1p = cos * dx + sin * dy;
	const y1p = -sin * dx + cos * dy;
	const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
	if (lambda > 1) {
		rx *= Math.sqrt(lambda);
		ry *= Math.sqrt(lambda);
	}
	const numerator = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
	const denominator = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
	const coef = (args.largeArc === args.sweep ? -1 : 1) * Math.sqrt(Math.max(0, numerator / denominator));
	const cxp = (coef * rx * y1p) / ry;
	const cyp = (-coef * ry * x1p) / rx;
	const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
	const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
	const angle = (ux: number, uy: number, vx: number, vy: number): number => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
	const theta = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
	let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
	if (!args.sweep && delta > 0) {
		delta -= 2 * Math.PI;
	} else if (args.sweep && delta < 0) {
		delta += 2 * Math.PI;
	}
	const segments = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
	const step = delta / segments;
	const t = (4 / 3) * Math.tan(step / 4);
	const point = (ux: number, uy: number): [number, number] => [
		cx + rx * ux * cos - ry * uy * sin,
		cy + rx * ux * sin + ry * uy * cos,
	];
	return Array.from({ length: segments }, (_, i): Command => {
		const a1 = theta + i * step;
		const a2 = a1 + step;
		const [c1x, c1y] = point(Math.cos(a1) - t * Math.sin(a1), Math.sin(a1) + t * Math.cos(a1));
		const [c2x, c2y] = point(Math.cos(a2) + t * Math.sin(a2), Math.sin(a2) - t * Math.cos(a2));
		const [x, y] = i === segments - 1 ? [x2, y2] : point(Math.cos(a2), Math.sin(a2));
		return { type: "C", x, x1: c1x, x2: c2x, y, y1: c1y, y2: c2y };
	});
};

/** Reads numbers, flags and command letters from path data, skipping the whitespace and commas between them. */
const createScanner = (d: string) => {
	let index = 0;
	const skip = (): number => {
		SEPARATOR.lastIndex = index;
		SEPARATOR.exec(d);
		return SEPARATOR.lastIndex;
	};
	const read = (pattern: RegExp): string | undefined => {
		pattern.lastIndex = skip();
		const match = pattern.exec(d);
		if (match) {
			index = pattern.lastIndex;
		}
		return match?.[0];
	};
	const required = (pattern: RegExp, what: string): string => {
		const value = read(pattern);
		if (value === undefined) {
			throw new Error(`mark.svg: path data "${d}" has a malformed ${what} at character ${index}.`);
		}
		return value;
	};
	return {
		command: (): string | undefined => read(COMMAND),
		/** Throws if anything is left after the last command. */
		end: (): void => {
			const at = skip();
			if (at < d.length) {
				throw new Error(`mark.svg: path data "${d}" has an unexpected "${d[at]}" at character ${at}.`);
			}
		},
		flag: (): boolean => required(FLAG, "arc flag") === "1",
		hasNumber: (): boolean => {
			NUMBER.lastIndex = skip();
			return NUMBER.test(d);
		},
		num: (): number => Number(required(NUMBER, "number")),
	};
};

type Scanner = ReturnType<typeof createScanner>;

/** The current point and the state S, T and a draw after Z need, with one method per path command. */
const createPen = (scan: Scanner) => {
	const out: Command[] = [];
	let [x, y] = [0, 0];
	let [startX, startY] = [0, 0];
	/** The last cubic's second control point and the last quadratic's control point, reflected by S and T. */
	let cubicControl: readonly [number, number] | undefined;
	let quadControl: readonly [number, number] | undefined;
	let closed = false;
	const point = (relative: boolean): [number, number] => {
		const [ox, oy] = relative ? [x, y] : [0, 0];
		return [ox + scan.num(), oy + scan.num()];
	};
	const line = (to: readonly [number, number]): void => {
		[x, y] = to;
		out.push({ type: "L", x, y });
	};
	const cubic = (c1: readonly [number, number], c2: readonly [number, number], to: readonly [number, number]): void => {
		out.push({ type: "C", x: to[0], x1: c1[0], x2: c2[0], y: to[1], y1: c1[1], y2: c2[1] });
		cubicControl = c2;
		[x, y] = to;
	};
	const quad = (q: readonly [number, number], to: readonly [number, number]): void => {
		const third = (from: number, control: number): number => from + ((control - from) * 2) / 3;
		cubic([third(x, q[0]), third(y, q[1])], [third(to[0], q[0]), third(to[1], q[1])], to);
		cubicControl = undefined;
		quadControl = q;
	};
	const reflect = (control: readonly [number, number] | undefined): [number, number] =>
		control ? [2 * x - control[0], 2 * y - control[1]] : [x, y];
	const draw: Record<string, (relative: boolean) => void> = {
		A: (relative) => {
			const radii: [number, number] = [scan.num(), scan.num()];
			const rotation = scan.num();
			const largeArc = scan.flag();
			const sweep = scan.flag();
			const to = point(relative);
			out.push(...arcToCubics({ from: [x, y], largeArc, radii, rotation, sweep, to }));
			[x, y] = to;
		},
		C: (relative) => cubic(point(relative), point(relative), point(relative)),
		H: (relative) => line([(relative ? x : 0) + scan.num(), y]),
		L: (relative) => line(point(relative)),
		M: (relative) => {
			[x, y] = point(relative);
			[startX, startY] = [x, y];
			out.push({ type: "M", x, y });
		},
		Q: (relative) => quad(point(relative), point(relative)),
		S: (relative) => cubic(reflect(cubicControl), point(relative), point(relative)),
		T: (relative) => quad(reflect(quadControl), point(relative)),
		V: (relative) => line([x, (relative ? y : 0) + scan.num()]),
		Z: () => {
			out.push({ type: "Z" });
			[x, y] = [startX, startY];
			closed = true;
		},
	};
	return {
		commands: out,
		run: (letter: string): void => {
			const upper = letter.toUpperCase();
			// A draw straight after Z starts a new subpath at the last move.
			if (closed && upper !== "M" && upper !== "Z") {
				out.push({ type: "M", x: startX, y: startY });
			}
			closed = false;
			// S and T reflect only a control point the command just before them left.
			if (upper !== "S") {
				cubicControl = undefined;
			}
			if (upper !== "T") {
				quadControl = undefined;
			}
			draw[upper]?.(letter !== upper);
		},
	};
};

/** The command that numbers after `letter`'s arguments repeat: the same one, except a move continues as lines. */
const repeated = (letter: string): string => {
	if (letter === "M") {
		return "L";
	}
	return letter === "m" ? "l" : letter;
};

/** SVG path data as absolute move, line, cubic and close commands. */
export const parsePathData = (d: string): Command[] => {
	const scan = createScanner(d);
	const pen = createPen(scan);
	let letter = scan.command();
	if (letter === undefined && d.trim()) {
		throw new Error(`mark.svg: path data "${d}" must start with a command.`);
	}
	while (letter !== undefined) {
		pen.run(letter);
		letter = letter.toUpperCase() !== "Z" && scan.hasNumber() ? repeated(letter) : scan.command();
	}
	scan.end();
	return pen.commands;
};

type Attributes = Partial<Record<string, string>>;

const arcTo = (rx: number, ry: number, x: number, y: number): string => `A${rx} ${ry} 0 0 1 ${x} ${y}`;
const numberAttr = (attrs: Attributes, key: string): number => Number(attrs[key] ?? 0);

const rectData = (attrs: Attributes): string => {
	const [x, y, w, h] = ["x", "y", "width", "height"].map((key) => numberAttr(attrs, key)) as [number, number, number, number];
	// A missing rx takes ry's value and the other way round.
	const rx = Math.min(Number(attrs.rx ?? attrs.ry ?? 0), w / 2);
	const ry = Math.min(Number(attrs.ry ?? attrs.rx ?? 0), h / 2);
	if (rx <= 0 || ry <= 0) {
		return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
	}
	return [
		`M${x + rx} ${y}H${x + w - rx}`,
		arcTo(rx, ry, x + w, y + ry),
		`V${y + h - ry}`,
		arcTo(rx, ry, x + w - rx, y + h),
		`H${x + rx}`,
		arcTo(rx, ry, x, y + h - ry),
		`V${y + ry}`,
		arcTo(rx, ry, x + rx, y),
		"Z",
	].join("");
};

const ellipseData = (attrs: Attributes, circle: boolean): string => {
	const [cx, cy] = [numberAttr(attrs, "cx"), numberAttr(attrs, "cy")];
	const [rx, ry] = circle ? [numberAttr(attrs, "r"), numberAttr(attrs, "r")] : [numberAttr(attrs, "rx"), numberAttr(attrs, "ry")];
	return `M${cx + rx} ${cy}${arcTo(rx, ry, cx, cy + ry)}${arcTo(rx, ry, cx - rx, cy)}${arcTo(rx, ry, cx, cy - ry)}${arcTo(rx, ry, cx + rx, cy)}Z`;
};

const polyData = (attrs: Attributes, closed: boolean): string => {
	const points = numbers(attrs.points ?? "");
	const pairs = points.flatMap((value, i) => (i % 2 === 0 ? [`${value} ${points[i + 1] ?? 0}`] : []));
	return pairs.length > 0 ? `M${pairs.join("L")}${closed ? "Z" : ""}` : "";
};

/** The path data of a shape, so every shape goes through the one parser. */
const SHAPE_DATA: Readonly<Record<string, (attrs: Attributes) => string>> = {
	circle: (attrs) => ellipseData(attrs, true),
	ellipse: (attrs) => ellipseData(attrs, false),
	path: (attrs) => attrs.d ?? "",
	polygon: (attrs) => polyData(attrs, true),
	polyline: (attrs) => polyData(attrs, false),
	rect: rectData,
};

const transformCommand = (m: Matrix, command: Command): Command => {
	const at = (px: number, py: number): [number, number] => [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]];
	if (command.type === "Z") {
		return command;
	}
	const [x, y] = at(command.x, command.y);
	if (command.type !== "C") {
		return { type: command.type, x, y };
	}
	const [x1, y1] = at(command.x1, command.y1);
	const [x2, y2] = at(command.x2, command.y2);
	return { type: "C", x, x1, x2, y, y1, y2 };
};

const attributes = (text: string): Attributes => {
	const attrs: Attributes = {};
	for (const match of text.matchAll(ATTR)) {
		attrs[match.groups?.key ?? ""] = match.groups?.double ?? match.groups?.single ?? "";
	}
	// The other targets swap only `fill` attributes, so a fill in a style would draw differently there.
	if (STYLE_FILL.test(attrs.style ?? "")) {
		throw new Error(`mark.svg: style="${attrs.style}" sets a fill; use the fill and fill-rule attributes instead.`);
	}
	return attrs;
};

const VIEW_BOX = /viewBox="(?<box>[^"]+)"/u;

/** What a `<g>` passes to its children. */
type Frame = { readonly evenOdd?: boolean; readonly fill?: string; readonly matrix: Matrix };

/** A shape element as a shape, or undefined when it has no fill or no outline. */
const toShape = (name: string, attrs: Attributes, frame: Frame): Shape | undefined => {
	if (frame.fill === "none") {
		return undefined;
	}
	// An unfilled shape is black in SVG, which is the ink placeholder.
	const role = PLACEHOLDERS[(frame.fill ?? "#000000").toLowerCase()];
	if (!role) {
		throw new Error(
			`mark.svg: a <${name}> is filled with "${frame.fill}", which is not a placeholder. Use #000000 (ink), #FF0000 (accent), #0000FF (secondary) or #00FF00 (tertiary).`
		);
	}
	const data = SHAPE_DATA[name]?.(attrs) ?? "";
	const commands = parsePathData(data).map((command) => transformCommand(frame.matrix, command));
	return commands.length > 0 ? { commands, evenOdd: frame.evenOdd ?? false, role } : undefined;
};

/** One opening tag: a group hands its frame to `push`, a shape becomes a shape; anything else is an error. */
const visit = (args: {
	readonly attrs: string;
	readonly name: string;
	readonly parent: Frame;
	readonly push?: (frame: Frame) => void;
}): Shape | undefined => {
	const { name, parent } = args;
	if (!(name === "g" || SHAPES.has(name))) {
		throw new Error(`mark.svg: <${name}> is not supported by the native mark targets; use paths, basic shapes and groups.`);
	}
	const attrs = attributes(args.attrs);
	const frame: Frame = {
		evenOdd: attrs["fill-rule"] ? attrs["fill-rule"] === "evenodd" : parent.evenOdd,
		fill: attrs.fill ?? parent.fill,
		matrix: multiply(parent.matrix, parseTransform(attrs.transform)),
	};
	if (name !== "g") {
		return toShape(name, attrs, frame);
	}
	args.push?.(frame);
	return undefined;
};

/** The mark's shapes, in drawing order, with the viewBox origin at 0,0. */
export const markGeometry = (svg: string): MarkGeometry => {
	const [vx = 0, vy = 0, width = 0, height = 0] = numbers(VIEW_BOX.exec(svg)?.groups?.box ?? "0 0 96 96");
	if (!(width > 0 && height > 0)) {
		throw new Error("mark.svg: the viewBox needs a positive width and height.");
	}
	const root: Frame = { matrix: [1, 0, 0, 1, -vx, -vy] };
	const stack: Frame[] = [root];
	const shapes: Shape[] = [];
	const source = svg.replace(COMMENTS, "").replace(TEXT_ELEMENTS, "");
	for (const match of source.matchAll(TAG)) {
		const { attrs = "", close, name = "", self } = match.groups ?? {};
		if (close && name === "g") {
			stack.pop();
		} else if (!(close || IGNORED.has(name))) {
			const shape = visit({ attrs, name, parent: stack.at(-1) ?? root, push: self ? undefined : (frame) => stack.push(frame) });
			if (shape) {
				shapes.push(shape);
			}
		}
	}
	const used = new Set(shapes.map((shape) => shape.role));
	return {
		decimals: Math.max(0, Math.min(3, 4 - Math.floor(Math.log10(Math.max(width, height))))),
		height,
		roles: ROLE_ORDER.filter((role) => used.has(role)),
		shapes,
		width,
	};
};

/** A coordinate rounded to `decimals` places, with no trailing zeros, no exponent and no negative zero. */
export const formatNumber = (value: number, decimals: number): string => {
	const rounded = Number(value.toFixed(decimals));
	return String(rounded === 0 ? 0 : rounded);
};
