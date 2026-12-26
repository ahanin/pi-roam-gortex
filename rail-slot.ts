// A place at the bottom of the coding app's sidebar, above its foot. Pi Roam has no extension point there, so this finds the foot in the
// page. A Pi Roam that draws its foot otherwise shows no block, and nothing else changes.
import { useEffect, useState } from "react";

const FOOT = "[data-coding-rail-foot]";

/** An element above the foot of each sidebar or drawer that shows and isn't collapsed. */
export function useRailSlots(): readonly HTMLElement[] {
	const [shown, setShown] = useState<readonly HTMLElement[]>([]);
	useEffect(() => {
		const slots = new Map<Element, HTMLElement>();
		const place = () => {
			const parents = new Set<Element>();
			const next: HTMLElement[] = [];
			for (const foot of document.querySelectorAll(FOOT)) {
				const parent = foot.parentElement;
				if (parent === null || parents.has(parent)) continue;
				parents.add(parent);
				let slot = slots.get(parent);
				if (slot === undefined) {
					slot = document.createElement("div");
					slot.setAttribute("data-gortex-rail", "");
					slot.style.flex = "none";
					slots.set(parent, slot);
				}
				// Placed once: where something else comes between it and the foot, it stays, or the two would move forever.
				if (slot.parentElement !== parent) parent.insertBefore(slot, foot);
				if (foot.closest("[data-coding-sidebar]")?.hasAttribute("data-collapsed") !== true) next.push(slot);
			}
			for (const [parent, slot] of slots) {
				if (parents.has(parent)) continue;
				slot.remove();
				slots.delete(parent);
			}
			setShown((had) => (had.length === next.length && had.every((slot, at) => slot === next[at]) ? had : next));
		};
		const observer = new MutationObserver(place);
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["data-collapsed", "data-coding-rail-foot"],
		});
		place();
		return () => {
			observer.disconnect();
			for (const slot of slots.values()) slot.remove();
		};
	}, []);
	return shown;
}
