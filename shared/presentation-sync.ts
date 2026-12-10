/**
 * Presentation windows follow whichever peer state has the newest `Date.now()` timestamp, so a
 * timestamp far in the future would win every comparison until that time. The server lowers
 * timestamps to at most this far ahead of its clock; machines whose clocks are off by less keep
 * syncing, and every peer can still outbid a lowered timestamp by one.
 */
export const MAX_PRESENTATION_CLOCK_SKEW_MS = 5 * 60_000;

/** Zoom range of the presentation frame. */
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
/** Far beyond any real deck; larger indexes only show the last slide. */
const MAX_SLIDE_INDEX = 100_000;

function clamp(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.min(max, Math.max(min, value));
}

/**
 * Keeps the view fields present on a presentation state in ranges every window can display, so a
 * peer cannot make slides unreadable for everyone following it. Zoom origins and laser positions
 * are percentages of the slide; the laser uses -1 while hidden.
 */
export function clampPresentationView(fields: Record<string, unknown>): void {
	if ("slideIndex" in fields) {
		fields.slideIndex = Math.trunc(clamp(fields.slideIndex, 0, MAX_SLIDE_INDEX, 0));
	}
	if ("zoom" in fields) {
		fields.zoom = clamp(fields.zoom, MIN_ZOOM, MAX_ZOOM, MIN_ZOOM);
	}
	for (const key of ["zoomOriginX", "zoomOriginY"]) {
		if (key in fields) {
			fields[key] = clamp(fields[key], 0, 100, 50);
		}
	}
	for (const key of ["laserXPercent", "laserYPercent"]) {
		if (key in fields) {
			fields[key] = clamp(fields[key], -1, 100, -1);
		}
	}
}
