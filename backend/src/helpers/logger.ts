import pino from "pino";
import pretty from "pino-pretty";

const LINE_BREAK_ESCAPES: Record<string, string> = {
	"\r\n": "\\r\\n",
	"\n": "\\n",
	"\r": "\\r",
	"\u0085": "\\u0085",
	"\u2028": "\\u2028",
	"\u2029": "\\u2029",
};
const LINE_BREAKS = /\r\n|[\n\r\u0085\u2028\u2029]/g;
const NON_LF_LINE_BREAKS = /\r\n|[\r\u0085\u2028\u2029]/g;
const JSON_RAW_LINE_BREAKS = /[\u0085\u2028\u2029]/g;
// The same set pino-pretty strips from values it prints itself; line breaks are escaped above first.
// oxlint-disable-next-line no-control-regex
const UNSAFE_CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/** Escapes line breaks so a value cannot continue on a new log line. */
export function escapeLineBreaks(value: string): string {
	return value.replace(LINE_BREAKS, (lineBreak) => LINE_BREAK_ESCAPES[lineBreak] ?? "");
}

function toSingleLine(value: unknown): string {
	return escapeLineBreaks(String(value)).replace(UNSAFE_CONTROL_CHARS, "");
}

type SerializedError = ReturnType<typeof pino.stdSerializers.err> & {
	aggregateErrors?: SerializedError[];
	[key: string]: unknown;
};

function causeChainMessages(error: unknown): string[] {
	const messages: string[] = [];
	const seen = new Set<unknown>();
	let current = error;
	while (current instanceof Object && !seen.has(current)) {
		seen.add(current);
		const { message, cause } = current as { message?: unknown; cause?: unknown };
		if (typeof message !== "string") {
			break;
		}
		messages.push(message);
		current = cause;
	}
	return messages;
}

function sanitizeSerializedError(serialized: SerializedError, raw: unknown): SerializedError {
	const errorPrototype = Object.getPrototypeOf(serialized) as object;
	if (typeof serialized.message === "string") {
		// pino-pretty prints this field as JSON, which already escapes CR and LF but not these.
		serialized.message = serialized.message.replace(JSON_RAW_LINE_BREAKS, escapeLineBreaks);
	}
	if (typeof serialized.stack === "string") {
		let stack = serialized.stack;
		// Stack frames stay on their own lines; only the error messages inside the stack are escaped.
		for (const message of causeChainMessages(raw)) {
			const escaped = escapeLineBreaks(message);
			if (message !== escaped) {
				// A replacer function keeps `$&` and similar in the message from being expanded.
				stack = stack.replaceAll(message, () => escaped);
			}
		}
		serialized.stack = stack.replace(NON_LF_LINE_BREAKS, escapeLineBreaks);
	}
	for (const [key, value] of Object.entries(serialized)) {
		if (value instanceof Object && Object.getPrototypeOf(value) === errorPrototype) {
			const nested = value as SerializedError;
			serialized[key] = sanitizeSerializedError(nested, nested.raw);
		}
	}
	if (Array.isArray(serialized.aggregateErrors)) {
		serialized.aggregateErrors = serialized.aggregateErrors.map((nested) =>
			nested instanceof Object ? sanitizeSerializedError(nested, nested.raw) : nested,
		);
	}
	return serialized;
}

/** pino's error serializer, with line breaks in error messages escaped. */
export function serializeError(error: unknown): unknown {
	try {
		const serialized = pino.stdSerializers.err(error as Error);
		if (serialized === error || !(serialized instanceof Object)) {
			return serialized;
		}
		return sanitizeSerializedError(serialized as SerializedError, error);
	} catch {
		// Logging must not throw; odd errors (throwing getters, cyclic aggregates) still get a line.
		return { type: "UnserializableError", message: toSingleLine(safeString(error)) };
	}
}

function safeString(value: unknown): string {
	try {
		return String(value);
	} catch {
		return "[unprintable error]";
	}
}

const prettyOptions: pretty.PrettyOptions = {
	colorize: process.stdout.isTTY === true && pretty.isColorSupported,
	ignore: "pid,hostname",
	translateTime: false,
	// Messages may contain user input; a line break must not be able to start a fake log line.
	messageFormat: (log, messageKey) => {
		const message = log[messageKey];
		if (
			typeof message !== "string" &&
			typeof message !== "number" &&
			typeof message !== "boolean"
		) {
			// pino-pretty omits the message when the formatter returns nothing.
			return undefined as unknown as string;
		}
		return toSingleLine(message);
	},
	customPrettifiers: {
		name: (name) => toSingleLine(name),
		caller: (caller) => toSingleLine(caller),
	},
};

export const logger = pino(
	{
		level: process.env.LOG_LEVEL || "info",
		timestamp: pino.stdTimeFunctions.isoTime,
		serializers: { err: serializeError },
	},
	pretty(prettyOptions),
);
