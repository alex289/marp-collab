import { useMemo, useSyncExternalStore } from "react";
import type { Awareness } from "y-protocols/awareness.js";

type AwarenessStates = ReturnType<Awareness["getStates"]>;

function createAwarenessStore<T>(
	awareness: Awareness | null,
	select: (states: AwarenessStates) => T,
	fallback: T,
	isEqual?: (prev: T, next: T) => boolean,
) {
	if (!awareness) {
		return {
			subscribe: () => () => {
				/* nothing to subscribe to */
			},
			getSnapshot: () => fallback,
		};
	}

	let snapshot = select(awareness.getStates());
	return {
		subscribe: (onChange: () => void) => {
			const handleChange = () => {
				const next = select(awareness.getStates());
				if (isEqual ? isEqual(snapshot, next) : Object.is(snapshot, next)) {
					return;
				}
				snapshot = next;
				onChange();
			};
			// Catch changes between render and subscription; React re-reads the snapshot afterwards.
			const initial = select(awareness.getStates());
			if (!(isEqual ? isEqual(snapshot, initial) : Object.is(snapshot, initial))) {
				snapshot = initial;
			}
			awareness.on("change", handleChange);
			return () => awareness.off("change", handleChange);
		},
		getSnapshot: () => snapshot,
	};
}

/**
 * Subscribes to awareness changes and returns `select(states)`. The selection is
 * recomputed only on awareness changes, so `select`, `fallback`, and `isEqual` must be stable.
 */
export function useAwarenessSnapshot<T>(
	awareness: Awareness | null,
	select: (states: AwarenessStates) => T,
	fallback: T,
	isEqual?: (prev: T, next: T) => boolean,
): T {
	const store = useMemo(
		() => createAwarenessStore(awareness, select, fallback, isEqual),
		[awareness, select, fallback, isEqual],
	);

	return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
