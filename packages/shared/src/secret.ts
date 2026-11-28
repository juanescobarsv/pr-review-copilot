/** Same symbol as util.inspect.custom; avoids a Node type dependency in a shared package. */
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

const REDACTED = "[REDACTED]";

/** Holds a credential in memory; it never appears in JSON, strings or inspect output. */
export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  toJSON(): string {
    return REDACTED;
  }

  toString(): string {
    return REDACTED;
  }

  [INSPECT](): string {
    return "Secret([REDACTED])";
  }
}
