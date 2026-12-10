/**
 * Presentation windows follow whichever peer state has the newest `Date.now()` timestamp, so a
 * timestamp far in the future would win every comparison until that time. The server lowers
 * timestamps to at most this far ahead of its clock; machines whose clocks are off by less keep
 * syncing, and every peer can still outbid a lowered timestamp by one.
 */
export const MAX_PRESENTATION_CLOCK_SKEW_MS = 5 * 60_000;

/** Zoom range of the presentation frame. */
export const MIN_PRESENTATION_ZOOM = 1;
export const MAX_PRESENTATION_ZOOM = 4;
/** Far beyond any real deck; larger indexes only show the last slide. */
export const MAX_PRESENTATION_SLIDE_INDEX = 100_000;

/** Clamps a finite number into the range, or returns `fallback` for anything else. */
export function clampPresentationNumber(
	value: unknown,
	min: number,
	max: number,
	fallback: number,
): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.min(max, Math.max(min, value));
}
