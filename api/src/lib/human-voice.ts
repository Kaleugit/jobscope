// The deterministic checks every text the candidate sends must pass: no dash
// used as punctuation, and none of the phrases that make a message read as
// written by an AI. Checked in code, never trusted to the prompt.

/**
 * A dash used as punctuation: the em dash anywhere, and the en dash or a
 * hyphen standing between spaces. "2019–2022" and "full-stack" are not dashes.
 */
const DASH = /—| – | - /g;

/** Phrases that mark a message as generated, in English and Portuguese. */
const AI_PHRASES: RegExp[] = [
  /\bi hope (?:this|my) (?:message|email|e-mail|note) finds you well\b/i,
  /\bhope you(?:'re| are) (?:doing )?well\b/i,
  /\bthank you for connecting\b/i,
  /\bthanks for connecting\b/i,
  /\bi came across your (?:profile|posting|post)\b/i,
  /\bi(?:'m| am) (?:so |very |really )?(?:excited|thrilled|eager|passionate|delighted)\b/i,
  /\bpassionate about\b/i,
  /\bexcited (?:about|by) the opportunity\b/i,
  /\b(?:delve|delving)\b/i,
  /\bleverag(?:e|ing)\b/i,
  /\bsynerg(?:y|ies)\b/i,
  /\bgame[- ]changer\b/i,
  /\bcutting[- ]edge\b/i,
  /\bfast[- ]paced\b/i,
  /\bseamless(?:ly)?\b/i,
  /\bspearhead(?:ed|ing)?\b/i,
  /\bin today'?s (?:fast|digital|competitive|ever)/i,
  /\bit(?:'s| is) worth noting\b/i,
  /\bfurthermore\b/i,
  /\bmoreover\b/i,
  /\bi would love to\b/i,
  /\blook(?:ing)? forward to hearing from you\b/i,
  /\bespero que (?:esta|essa) mensagem\b/i,
  /\bespero que (?:esteja|você esteja) bem\b/i,
  /\bobrigad[oa] por (?:aceitar|conectar)\b/i,
  /\b(?:sou |estou )?apaixonad[oa] por\b/i,
  /\b(?:muito |super )?animad[oa] com a oportunidade\b/i,
  /\bsinergia\b/i,
  /\balavanc(?:ar|ando)\b/i,
  /\bvale (?:a pena )?ressaltar\b/i,
  /\balém disso\b/i,
];

/** What is wrong with a text, as feedback the model can act on. Empty: it passes. */
export function humanVoiceProblems(text: string): string[] {
  const problems: string[] = [];
  const dashes = text.match(DASH)?.length ?? 0;
  if (dashes > 0) {
    problems.push(
      `${dashes} dash(es) used as punctuation (em dash, or an en dash or hyphen between spaces). Never use them: write a comma, a full stop or a new sentence.`
    );
  }
  const phrases = AI_PHRASES.map((re) => text.match(re)?.[0]).filter((m): m is string => Boolean(m));
  if (phrases.length > 0) {
    problems.push(
      `phrases that read as written by an AI: ${phrases.map((p) => `"${p}"`).join(", ")}. Say the plain thing a person would write, or cut the sentence.`
    );
  }
  return problems;
}

/** Last resort after the rewrite: a dash never reaches the person, whatever the model did. */
export function stripDashes(text: string): string {
  return text
    .replace(/\s*—\s*/g, ", ")
    .replace(/ [–-] /g, ", ")
    .replace(/,\s*,/g, ",")
    .replace(/ ,/g, ",");
}

/** The plain-language rule the prompts carry, the same list the check enforces. */
export const HUMAN_VOICE_RULE = `SOUND LIKE A PERSON, NOT AN AI. This text goes out under the candidate's name.
- Never use a dash as punctuation: no em dash, no en dash or hyphen between spaces. Use a comma, a full stop or a new sentence. This is checked automatically.
- Plain, natural words, the way people write a quick professional message. Short sentences. Contractions are fine in English.
- Never: "I hope this message finds you well", "thank you for connecting", "I came across your profile", "I'm excited/thrilled/passionate", "leverage", "delve", "synergy", "cutting-edge", "fast-paced", "seamless", "spearhead", "furthermore", "moreover", "I would love to", "looking forward to hearing from you", and in Portuguese "espero que esta mensagem", "apaixonado por", "animado com a oportunidade", "sinergia", "alavancar", "além disso". These are checked automatically.`;
