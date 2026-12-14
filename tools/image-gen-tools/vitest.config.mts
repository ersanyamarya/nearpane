import { defineConfig } from "vitest/config";

export default defineConfig(() => ({
	cacheDir: "../../node_modules/.vite/tools/image-gen-tools",
	root: import.meta.dirname,
	test: {
		environment: "node",
		include: ["lib/**/*.spec.ts"],
		name: "@nearpane/image-gen-tools",
		watch: false,
	},
}));
