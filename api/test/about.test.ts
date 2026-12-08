import { describe, expect, it } from "vitest";
import { scoringProfile } from "../src/lib/about";
import { buildGenerationPrompt, profileSource } from "../src/lib/cv-rules";

describe("scoringProfile", () => {
  it("joins the resume summary and what the person wrote, the latter marked as winning", () => {
    const text = scoringProfile("Backend developer, 5 years.", "Contractor only.");
    expect(text).toContain("FROM THE RESUME:\nBackend developer, 5 years.");
    expect(text).toContain("WRITTEN BY THE PERSON (wins where it disagrees with the resume):\nContractor only.");
    expect(text.indexOf("FROM THE RESUME")).toBeLessThan(text.indexOf("WRITTEN BY THE PERSON"));
  });

  it("works with only one of the two", () => {
    expect(scoringProfile("Summary.", undefined)).toBe("FROM THE RESUME:\nSummary.");
    expect(scoringProfile(undefined, "  About.  ")).toBe("WRITTEN BY THE PERSON (wins where it disagrees with the resume):\nAbout.");
  });

  it("is empty when there is nothing, so the run reports a missing profile", () => {
    expect(scoringProfile(undefined, "   ")).toBe("");
  });

  it("caps what the person wrote", () => {
    expect(scoringProfile(undefined, "x".repeat(20_000)).length).toBeLessThan(8_200);
  });
});

describe("profileSource", () => {
  it("reads the resume and about you together, about you winning", () => {
    const text = profileSource(true, "Do not claim Kubernetes.");
    expect(text).toContain("the attached resume plus what the candidate wrote");
    expect(text).toContain("what the candidate wrote wins");
    expect(text).toContain("WRITTEN BY THE CANDIDATE:\nDo not claim Kubernetes.");
  });

  it("uses the resume alone when there is no about you", () => {
    const text = profileSource(true, "  ");
    expect(text).toContain("the attached resume.");
    expect(text).not.toContain("WRITTEN BY THE CANDIDATE");
  });

  it("uses about you alone when there is no resume", () => {
    const text = profileSource(false, "Notes.");
    expect(text).not.toContain("attached resume");
    expect(text).toContain("WRITTEN BY THE CANDIDATE:\nNotes.");
  });

  it("ends the generation prompt", () => {
    const prompt = buildGenerationPrompt({
      hasResume: true,
      withLetter: true,
      aboutYou: "Notes.",
      market: "latam",
      company: "Acme",
      role: "Engineer",
      requiredSkills: ["TypeScript"],
      today: "2026-12-08",
    });
    expect(prompt.trimEnd().endsWith("WRITTEN BY THE CANDIDATE:\nNotes.")).toBe(true);
    expect(prompt).not.toMatch(/master profile/i);
  });

  it("leaves the letter out when only the resume is asked for", () => {
    const base = { hasResume: true, market: "latam" as const, company: "Acme", role: "Engineer", requiredSkills: [], today: "2026-12-08" };
    const both = buildGenerationPrompt({ ...base, withLetter: true });
    const resumeOnly = buildGenerationPrompt({ ...base, withLetter: false });
    expect(both).toContain("COVER LETTER. Four short paragraphs");
    expect(resumeOnly).not.toContain("COVER LETTER. Four short paragraphs");
    expect(resumeOnly).toContain("Do NOT write a cover letter");
  });
});
