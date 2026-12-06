import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useHotkey } from "@tanstack/react-hotkeys";

type Theme = "dark" | "light" | "system";

type ThemeProviderProps = {
	children: React.ReactNode;
	defaultTheme?: Theme;
	storageKey?: string;
};

type ThemeProviderState = {
	theme: Theme;
	resolvedTheme: "dark" | "light";
	setTheme: (theme: Theme) => void;
};

const ThemeProviderContext = createContext<ThemeProviderState>({
	theme: "system",
	resolvedTheme: "light",
	setTheme: () => {
		/* empty */
	},
});

const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

function isTheme(value: string | null): value is Theme {
	return value === "light" || value === "dark" || value === "system";
}

let darkSchemeMedia: MediaQueryList | undefined;

function getDarkSchemeMedia() {
	darkSchemeMedia ??= window.matchMedia(DARK_SCHEME_QUERY);
	return darkSchemeMedia;
}

function subscribeToColorScheme(onChange: () => void) {
	const media = getDarkSchemeMedia();
	media.addEventListener("change", onChange);
	return () => media.removeEventListener("change", onChange);
}

function getPrefersDark() {
	return getDarkSchemeMedia().matches;
}

function applyTheme(resolved: "dark" | "light") {
	const root = document.documentElement;
	root.classList.remove("light", "dark");
	root.classList.add(resolved);
	root.style.colorScheme = resolved;
}

export function ThemeProvider({
	children,
	defaultTheme = "system",
	storageKey = "theme",
}: ThemeProviderProps) {
	const [theme, setThemeState] = useState<Theme>(() => {
		const stored = localStorage.getItem(storageKey);
		return isTheme(stored) ? stored : defaultTheme;
	});
	const prefersDark = useSyncExternalStore(subscribeToColorScheme, getPrefersDark);
	const resolvedTheme = theme === "system" ? (prefersDark ? "dark" : "light") : theme;

	const setTheme = (next: Theme) => {
		localStorage.setItem(storageKey, next);
		setThemeState(next);
	};

	useHotkey("D", () => setTheme(theme === "dark" ? "light" : "dark"));

	useEffect(() => {
		applyTheme(resolvedTheme);
	}, [resolvedTheme]);

	return (
		<ThemeProviderContext value={{ theme, resolvedTheme, setTheme }}>
			{children}
		</ThemeProviderContext>
	);
}

export function useTheme() {
	return useContext(ThemeProviderContext);
}
