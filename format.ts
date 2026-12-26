// Numbers as the pane shows them.
import type { Sums } from "./contract.ts";

/** What savings show as. */
export type Unit = "tokens" | "money";

export function tokens(count: number): string {
	if (count >= 999_500) return `${(count / 1e6).toFixed(1)}M`;
	return count >= 1_000 ? `${Math.round(count / 1_000)}k` : String(count);
}

export function dollars(value: number): string {
	if (value > 0 && value < 0.01) return "<$0.01";
	return value >= 100 ? `$${Math.round(value).toLocaleString("en-US")}` : `$${value.toFixed(2)}`;
}

/** What `sums` saved, in `unit`; `none` in money where no call's model is known. */
export const amount = (sums: Sums, unit: Unit, none: string): string =>
	unit === "tokens" ? tokens(sums.saved) : sums.calls > 0 && sums.unpriced === sums.calls ? none : dollars(sums.money);

/** How much of what agents would have read stayed out of their context. */
export const percent = ({ saved, sent }: { readonly saved: number; readonly sent: number }): number =>
	saved + sent === 0 ? 0 : Math.round((100 * saved) / (saved + sent));

export const gigabytes = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;

/** A folder's name: its last part. */
export const nameOf = (folder: string): string => folder.split(/[/\\]/).filter(Boolean).at(-1) ?? folder;
