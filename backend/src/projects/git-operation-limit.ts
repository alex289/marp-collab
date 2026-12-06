/**
 * Each Git operation can run a worker with a substantial memory allowance, and a slow remote can
 * hold one for minutes. Keep the total low for small hosts and stop one user from taking every slot.
 */
export const MAX_CONCURRENT_GIT_OPERATIONS = 2;
export const MAX_CONCURRENT_GIT_OPERATIONS_PER_USER = 1;
let runningGitOperations = 0;
const runningByUser = new Map<string, number>();

export function beginGitOperation(userId: string): (() => void) | null {
	const userOperations = runningByUser.get(userId) ?? 0;
	if (
		runningGitOperations >= MAX_CONCURRENT_GIT_OPERATIONS ||
		userOperations >= MAX_CONCURRENT_GIT_OPERATIONS_PER_USER
	) {
		return null;
	}
	runningGitOperations++;
	runningByUser.set(userId, userOperations + 1);
	let released = false;
	return () => {
		if (!released) {
			released = true;
			runningGitOperations--;
			const remaining = (runningByUser.get(userId) ?? 1) - 1;
			if (remaining > 0) {
				runningByUser.set(userId, remaining);
			} else {
				runningByUser.delete(userId);
			}
		}
	};
}
