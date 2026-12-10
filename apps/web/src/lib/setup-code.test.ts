import { describe, expect, it } from "vitest";
import { looksLikeSetupCode, parseSetupFragment } from "./setup-code.js";

describe("looksLikeSetupCode", () => {
  it("accepts 16 letters or digits once spaces and dashes go, in any case", () => {
    expect(looksLikeSetupCode("AB12-CD34-EF56-7890")).toBe(true);
    expect(looksLikeSetupCode("ab12-cd34-ef56-7890")).toBe(true);
    expect(looksLikeSetupCode(" ab12 cd34 ef56 7890 ")).toBe(true);
    expect(looksLikeSetupCode("ab12cd34ef567890")).toBe(true);
  });
  it("refuses anything else", () => {
    for (const bad of ["", "ASDFasdf#1", "AB12-CD34-EF56-789", "AB12-CD34-EF56-78901", "AB12-CD34-EF56-789!", "AB12_CD34_EF56_7890"]) {
      expect(looksLikeSetupCode(bad), bad).toBe(false);
    }
  });
});

describe("parseSetupFragment", () => {
  it("reads the code and a decoded name, and leaves other parts of the fragment", () => {
    expect(parseSetupFragment("#setup=AB12-CD34-EF56-7890&name=Ben%20Huffer&x=1")).toEqual({
      link: { code: "AB12-CD34-EF56-7890", name: "Ben Huffer" },
      rest: "#x=1",
    });
  });
  it("cuts a long name to 60 characters", () => {
    expect(parseSetupFragment(`#setup=A&name=${"n".repeat(100)}`).link!.name).toHaveLength(60);
  });
  it("takes nothing from a fragment without a code", () => {
    expect(parseSetupFragment("#invitation=abc")).toEqual({ rest: "#invitation=abc" });
    expect(parseSetupFragment("")).toEqual({ rest: "" });
  });
});
