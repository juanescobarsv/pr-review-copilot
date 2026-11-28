import { ApiError, RunErrorCode } from "@prc/shared";
import { describe, expect, it } from "vitest";
import { errorMessage, toErrorKind } from "./errors";

describe("run error messages", () => {
  it("has a specific message for every run error code", () => {
    const generic = errorMessage("internal");
    for (const code of RunErrorCode.options) {
      expect(toErrorKind(code), code).toBe(code);
      if (code !== "internal") expect(errorMessage(code), code).not.toBe(generic);
    }
    for (const code of ApiError.shape.code.options) expect(toErrorKind(code), code).toBe(code);
  });

  it("explains a missing recording instead of blaming the engine", () => {
    expect(errorMessage("no_recording")).toMatch(/no recording/i);
    expect(errorMessage("no_recording")).not.toBe(errorMessage("engine_unavailable"));
  });

  it("maps unknown codes to the generic message", () => {
    expect(toErrorKind("__proto__")).toBe("internal");
    expect(errorMessage("something-new")).toBe(errorMessage("internal"));
  });
});
