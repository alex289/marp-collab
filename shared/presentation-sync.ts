/**
 * Presentation windows follow the newest `Date.now()` timestamp, so the server caps timestamps at
 * this far ahead of its clock. Clocks that are off by less still sync.
 */
export const MAX_PRESENTATION_CLOCK_SKEW_MS = 5 * 60_000;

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
 * Clamps the view fields present to ranges every window can display. Zoom origins and laser
 * positions are slide percentages; the laser is -1 while hidden.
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
