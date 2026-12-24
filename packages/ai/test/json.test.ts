import { describe, expect, it } from "vitest";
import { extractJson } from "../src/json";

describe("extractJson", () => {
  it("reads plain, fenced and wrapped JSON and drops <think> blocks", () => {
    expect(extractJson('{"text":"hi"}')).toEqual({ text: "hi" });
    expect(extractJson('Sure!\n```json\n{"text":"hi"}\n```')).toEqual({ text: "hi" });
    expect(extractJson('<think>{"text":"no"}</think>Here: {"text":"yes"} done')).toEqual({ text: "yes" });
  });
  it("throws when there is no object", () => {
    expect(() => extractJson("no json here")).toThrow();
  });
});
