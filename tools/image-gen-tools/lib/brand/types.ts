import type { Identity } from "./identity.ts";
import type { Lockup } from "./lockup.ts";

/** A file a target wants written. Text files are compared by `--check`; binary ones are only rewritten. */
export type Output = { readonly data: Buffer | string; readonly file: string };

export type TargetContext = {
	readonly dir: string;
	readonly identity: Identity;
	readonly lockup: Lockup;
	readonly repoRoot: string;
};
