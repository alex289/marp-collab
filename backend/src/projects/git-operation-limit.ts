import { createConcurrencyLimit } from "../helpers/concurrency-limit.ts";

/** Each operation runs a memory-hungry worker, which a slow remote can hold for minutes. */
export const MAX_CONCURRENT_GIT_OPERATIONS = 3;
export const MAX_CONCURRENT_GIT_OPERATIONS_PER_USER = 2;

export const beginGitOperation = createConcurrencyLimit(
	MAX_CONCURRENT_GIT_OPERATIONS,
	MAX_CONCURRENT_GIT_OPERATIONS_PER_USER,
);
