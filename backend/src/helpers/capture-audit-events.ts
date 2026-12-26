import type { TestContext } from "node:test";
import { logger } from "./logger.ts";

/** Test helper: collects the audit events logged for the rest of the test instead of printing them. */
export function captureAuditEvents(t: TestContext): Record<string, unknown>[] {
	const events: Record<string, unknown>[] = [];
	for (const level of ["info", "warn"] as const) {
		t.mock.method(logger, level, (fields: unknown) => {
			if (typeof fields === "object" && fields !== null && "audit" in fields) {
				events.push({ level, ...fields });
			}
		});
	}
	return events;
}
