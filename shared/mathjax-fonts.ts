type GlyphMap = Record<string | number, unknown>;

type DynamicFile = {
	promise: Promise<unknown> | null;
	setup(font: {
		defineChars(variant: string, chars: GlyphMap): void;
		defineDelimiters(delimiters: GlyphMap): void;
		addDynamicFontCss(): void;
	}): void;
};

type MathFontClass = {
	dynamicFiles: Record<string, DynamicFile>;
	defaultChars: Record<string, GlyphMap>;
	defaultDelimiters: GlyphMap;
};

/**
 * Makes an imported MathJax glyph file part of the font's defaults. MathJax would add it to one font
 * instance only, but Marp creates a new one for every render and cannot wait for glyphs to load.
 */
export function installMathGlyphs(fontClass: unknown, name: string) {
	const font = fontClass as MathFontClass;
	const file = font.dynamicFiles[name];
	if (!file) {
		return;
	}
	file.setup({
		defineChars: (variant, chars) => {
			font.defaultChars[variant] = Object.assign(font.defaultChars[variant] ?? {}, chars);
		},
		defineDelimiters: (delimiters) => Object.assign(font.defaultDelimiters, delimiters),
		addDynamicFontCss: () => undefined,
	});
	delete font.dynamicFiles[name];
}

/** Lets MathJax request a glyph file again after it failed to load. */
export function resetMathGlyphs(fontClass: unknown, name: string) {
	const file = (fontClass as MathFontClass).dynamicFiles[name];
	if (file) {
		file.promise = null;
	}
}

export function installAllMathGlyphs(fontClass: unknown) {
	for (const name of Object.keys((fontClass as MathFontClass).dynamicFiles)) {
		installMathGlyphs(fontClass, name);
	}
}
