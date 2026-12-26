// The files the plugin ships, in a folder of their own: `node_modules` holds Pi Roam's own plugins, and none may lie in another.
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

export function pluginCopy(): { readonly path: string; remove(): void } {
	const path = mkdtempSync(join(tmpdir(), "pi-gortex-plugin-"));
	for (const file of readdirSync(ROOT))
		if (/\.(tsx?|css)$|^(package|plugin)\.json$/.test(file)) copyFileSync(join(ROOT, file), join(path, file));
	return { path, remove: () => rmSync(path, { recursive: true, force: true }) };
}
