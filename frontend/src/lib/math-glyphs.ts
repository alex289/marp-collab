// Loaded on demand by lib/marp.ts. MathJax keeps less common glyphs, such as script letters, umlauts
// and Cyrillic, in separate files.
import { MathJaxNewcmFont } from "@mathjax/mathjax-newcm-font/mjs/svg.js";
import { installMathGlyphs, resetMathGlyphs } from "../../../shared/mathjax-fonts.ts";

const directory = "../../node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic";
const files = import.meta.glob(
	"../../node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic/*.js",
);

export async function loadMathGlyphs(name: string) {
	try {
		await files[`${directory}/${name}.js`]?.();
	} catch (error) {
		resetMathGlyphs(MathJaxNewcmFont, name);
		throw error;
	}
	installMathGlyphs(MathJaxNewcmFont, name);
}
