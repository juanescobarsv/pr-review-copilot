export type LogFields = Record<string, string | number | boolean>;

export interface Logger {
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
}

/** Default logger for tests and scripts: drops everything. */
export const noopLogger: Logger = {
  info: () => undefined,
  warn: () => undefined,
};

/** One JSON object per line on stdout, ready for the platform log drain. */
export const consoleLogger: Logger = {
  info: (message, fields) => console.log(JSON.stringify({ level: "info", message, ...fields })),
  warn: (message, fields) => console.warn(JSON.stringify({ level: "warn", message, ...fields })),
};
