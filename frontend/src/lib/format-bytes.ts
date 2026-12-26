const UNITS = ["B", "KB", "MB", "GB", "TB"];

export function formatBytes(bytes: number): string {
	let value = bytes;
	let unit = 0;
	// Compare the rounded value, or 1023.99 KB would read as "1024 KB".
	while (unit < UNITS.length - 1 && Math.round(value * 10) / 10 >= 1024) {
		value /= 1024;
		unit += 1;
	}
	return `${Math.round(value * 10) / 10} ${UNITS[unit]}`;
}
