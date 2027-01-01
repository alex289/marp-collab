import { Marp } from "@marp-team/marp-core/full";
// Glyphs missing during a render would reject a promise nobody handles, which ends the process.
import "./mathjax-fonts.ts";
import {
	MARP_IMAGE_RULE,
	guardHighlighter,
	installDiagramImageRewriter,
	installMathSanitizer,
	rewriteMarpImages,
} from "../../../shared/marp-dialect.ts";

export function createMarpWithImageRewriter(
	rewrite: (src: string) => string,
	options?: ConstructorParameters<typeof Marp>[0],
) {
	const marp = new Marp({
		...options,
		html: {
			...Marp.html,
			img: {
				...(Marp.html.img as Record<string, boolean>),
				src: rewrite,
			},
		},
	});
	marp.use((md) => {
		md.inline.ruler2.after(MARP_IMAGE_RULE, "rewrite_image_urls", rewriteMarpImages(rewrite));
	});
	marp.use(installDiagramImageRewriter, rewrite);
	marp.use(installMathSanitizer);
	guardHighlighter(marp);
	return marp;
}
