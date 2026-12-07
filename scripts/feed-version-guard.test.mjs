import { describe, expect, it } from "vitest";
import { assertPublishable, compareVersions } from "./feed-version-guard.mjs";

describe("compareVersions", () => {
  it("orders releases and betas by SemVer precedence", () => {
    expect(compareVersions("1.0.2", "1.0.1")).toBe(1);
    expect(compareVersions("1.0.2-beta.1", "1.0.2")).toBe(-1);
    expect(compareVersions("1.0.2-beta.10", "1.0.2-beta.9")).toBe(1);
    expect(compareVersions("1.10.0", "1.9.9")).toBe(1);
    expect(compareVersions("1.0.2", "1.0.2")).toBe(0);
  });

  it("rejects anything that is not X.Y.Z or X.Y.Z-beta.N", () => {
    expect(() => compareVersions("1.0", "1.0.0")).toThrow();
    expect(() => compareVersions("1.0.0-rc.1", "1.0.0")).toThrow();
    expect(() => compareVersions("01.0.0", "1.0.0")).toThrow();
  });
});

describe("assertPublishable", () => {
  it("allows the first publication of a feed", () => {
    expect(() => assertPublishable("1.0.2", undefined)).not.toThrow();
  });

  it("allows a strictly newer version", () => {
    expect(() =>
      assertPublishable("1.0.3", { version: "1.0.2" }),
    ).not.toThrow();
    expect(() =>
      assertPublishable("1.0.2", { version: "1.0.2-beta.4" }),
    ).not.toThrow();
  });

  it("refuses the same or an older version (downgrade)", () => {
    expect(() => assertPublishable("1.0.2", { version: "1.0.2" })).toThrow(
      /not newer/,
    );
    expect(() => assertPublishable("1.0.1", { version: "1.0.2" })).toThrow(
      /not newer/,
    );
    expect(() =>
      assertPublishable("1.0.2-beta.1", { version: "1.0.2" }),
    ).toThrow(/not newer/);
  });

  it("refuses a feed without a valid version", () => {
    expect(() => assertPublishable("1.0.2", {})).toThrow();
  });
});
