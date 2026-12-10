/**
 * Admits at most `total` operations at a time, and at most `perUser` for any one user, so one
 * user cannot take every slot. Returns a release function, or null when the operation must wait.
 */
export function createConcurrencyLimit(
	total: number,
	perUser: number,
): (userId: string) => (() => void) | null {
	let running = 0;
	const runningByUser = new Map<string, number>();
	return (userId) => {
		const userOperations = runningByUser.get(userId) ?? 0;
		if (running >= total || userOperations >= perUser) {
			return null;
		}
		running++;
		runningByUser.set(userId, userOperations + 1);
		let released = false;
		return () => {
			if (!released) {
				released = true;
				running--;
				const remaining = (runningByUser.get(userId) ?? 1) - 1;
				if (remaining > 0) {
					runningByUser.set(userId, remaining);
				} else {
					runningByUser.delete(userId);
				}
			}
		};
	};
}
