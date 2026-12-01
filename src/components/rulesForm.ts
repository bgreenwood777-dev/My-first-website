/**
 * Draft state machine behind the dashboard's "Service rules" editor
 * (RulesForm in ~/routes/internal).
 *
 * Regression: the editor used to snapshot `rules.join("\n")` in useState once
 * at mount — before /api/internal/plans had answered — so the textarea stayed
 * empty in the browser and pressing "Save rules" would wipe the stored rules.
 * These pure helpers carry the whole behaviour so it can be tested without a
 * DOM: the server copy is adopted once it loads, unsaved typing is never
 * clobbered, and an empty list is never saved.
 */

export type RulesDraft = {
  /** What the textarea shows. */
  text: string;
  /** True once the owner has typed since the last adoption or save. */
  dirty: boolean;
  /** The server text already adopted (or ""), used to detect prop changes. */
  adopted: string;
};

/** The textarea text for a set of stored rules (one rule per line). */
export function rulesToText(rules: string[]): string {
  return rules.join("\n");
}

/** What a save would write: non-blank, trimmed lines of the textarea. */
export function parseRulesText(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Mount state: adopt whatever the parent already has (possibly nothing). */
export function initialRulesDraft(rules: string[]): RulesDraft {
  const text = rulesToText(rules);
  return { text, dirty: false, adopted: text };
}

/**
 * Call on every render with the current rules prop. While the draft is
 * pristine it adopts the server copy (this is what fills the textarea once
 * the fetch lands); while it is dirty it only records the new server copy so
 * unsaved typing is never clobbered. Returns the same object when there is
 * nothing to change, so callers can guard their setState.
 */
export function adoptServerRules(draft: RulesDraft, rules: string[]): RulesDraft {
  const text = rulesToText(rules);
  if (text === draft.adopted) return draft;
  if (draft.dirty) return { ...draft, adopted: text };
  return { text, dirty: false, adopted: text };
}

/** An edit in the textarea marks the draft dirty until it is saved. */
export function editRulesText(draft: RulesDraft, text: string): RulesDraft {
  return { ...draft, text, dirty: true };
}

/**
 * The rules a save would write, and — for an empty list — the reason the
 * editor refuses: saving one would wipe the stored rules.
 */
export function savableRules(draft: RulesDraft): {
  rules: string[];
  error: string | null;
} {
  const rules = parseRulesText(draft.text);
  if (rules.length === 0) {
    return { rules: [], error: "Add at least one rule before saving." };
  }
  return { rules, error: null };
}

/** After a successful save the saved copy becomes the adopted server copy. */
export function savedRulesDraft(rules: string[]): RulesDraft {
  const text = rulesToText(rules);
  return { text, dirty: false, adopted: text };
}
