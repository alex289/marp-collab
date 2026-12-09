import pino from "pino";
import pretty from "pino-pretty";

export const logger = pino(
	{
		level: process.env.LOG_LEVEL || "info",
		timestamp: pino.stdTimeFunctions.isoTime,
	},
	pretty({
		colorize: process.stdout.isTTY === true && pretty.isColorSupported,
		ignore: "pid,hostname",
		translateTime: false,
	}),
);
