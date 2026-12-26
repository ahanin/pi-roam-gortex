// A broken chain link: the kit's `LinkIcon`, struck through. Pi Roam hands plugins no such icon.
import { LinkIcon } from "@earendil-works/pi-roam/v1/web";

export function LinkOffIcon() {
	return (
		<LinkIcon>
			<path d="M170-790 790-170" fill="none" stroke="currentColor" strokeWidth={72} />
		</LinkIcon>
	);
}
