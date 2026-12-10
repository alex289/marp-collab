import { createConcurrencyLimit } from "../helpers/concurrency-limit.ts";

/**
 * Each Git operation can run a worker with a substantial memory allowance, and a slow remote can
 * hold one for minutes. Keep the total low for small hosts and stop one user from taking every slot.
 */
export const MAX_CONCURRENT_GIT_OPERATIONS = 3;
export const MAX_CONCURRENT_GIT_OPERATIONS_PER_USER = 2;

export const beginGitOperation = createConcurrencyLimit(
	MAX_CONCURRENT_GIT_OPERATIONS,
	MAX_CONCURRENT_GIT_OPERATIONS_PER_USER,
);
