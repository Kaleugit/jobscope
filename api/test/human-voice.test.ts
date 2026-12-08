import { describe, expect, it } from "vitest";
import { humanVoiceProblems, stripDashes } from "../src/lib/human-voice";
import { cleanExtra } from "../src/lib/extras";

describe("humanVoiceProblems", () => {
  it("finds dashes used as punctuation", () => {
    expect(humanVoiceProblems("I build APIs — and I ship them.")[0]).toMatch(/1 dash/);
    expect(humanVoiceProblems("I build APIs – fast.")[0]).toMatch(/dash/);
    expect(humanVoiceProblems("I build APIs - fast.")[0]).toMatch(/dash/);
  });

  it("leaves hyphenated words and ranges alone", () => {
    expect(humanVoiceProblems("Full-stack developer, 2019–2022, on AWS.")).toEqual([]);
  });

  it("finds phrases that read as AI, in English and Portuguese", () => {
    const [problem] = humanVoiceProblems("Hi Ana, I hope this message finds you well. I'm thrilled to apply.");
    expect(problem).toContain('"I hope this message finds you well"');
    expect(problem).toContain("I'm thrilled");
    expect(humanVoiceProblems("Olá, sou apaixonado por tecnologia.")[0]).toContain("apaixonado por");
  });

  it("passes a plain message", () => {
    expect(humanVoiceProblems("Hi Ana, I applied for the backend role. I run Node.js APIs on AWS. Could we talk this week?")).toEqual([]);
  });
});

describe("stripDashes", () => {
  it("turns every punctuation dash into a comma and keeps hyphens", () => {
    expect(stripDashes("I build APIs — and ship them - fast – always. Full-stack.")).toBe(
      "I build APIs, and ship them, fast, always. Full-stack."
    );
  });

  it("still applies to what cleanExtra leaves", () => {
    expect(stripDashes(cleanExtra("```\nHi — I build things.\n```"))).toBe("Hi, I build things.");
  });
});
