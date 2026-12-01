/**
 * RulesForm's draft state machine (`bun test`).
 *
 * Regression: the dashboard's "Service rules" textarea snapshotted
 * `rules.join("\n")` in useState once at mount — before /api/internal/plans
 * had answered — so it rendered empty in the browser and pressing "Save
 * rules" would have wiped the stored rules. These tests pin the corrected
 * behaviour through the same helpers the component renders with
 * (~/components/rulesForm): the server copy is adopted once it loads,
 * unsaved typing is never clobbered, and an empty list is never saved.
 */
import { describe, expect, test } from "bun:test";

import {
  adoptServerRules,
  editRulesText,
  initialRulesDraft,
  parseRulesText,
  savedRulesDraft,
  savableRules,
} from "~/components/rulesForm";
import { RULES_SEED } from "~/server/internal";

describe("the rules textarea adopts the server copy once loaded", () => {
  test("mounting before /api/internal/plans answers, then the fetch lands", () => {
    const mounted = initialRulesDraft([]);
    expect(mounted.text).toBe("");
    expect(mounted.dirty).toBe(false);

    const loaded = adoptServerRules(mounted, [...RULES_SEED]);
    expect(loaded.text).toBe(RULES_SEED.join("\n"));
    expect(loaded.text.length).toBeGreaterThan(0);
    expect(loaded.dirty).toBe(false);
  });

  test("unsaved typing survives a rules update arriving late", () => {
    let draft = adoptServerRules(initialRulesDraft([]), [...RULES_SEED]);
    draft = editRulesText(draft, draft.text + "\nA fifth rule");
    const late = adoptServerRules(draft, ["Server changed under us"]);
    expect(late.text).toBe(RULES_SEED.join("\n") + "\nA fifth rule");
    expect(late.dirty).toBe(true);
  });

  test("a pristine draft follows later server changes (e.g. another save)", () => {
    let draft = adoptServerRules(initialRulesDraft([]), [...RULES_SEED]);
    draft = adoptServerRules(draft, ["One rule now"]);
    expect(draft.text).toBe("One rule now");
    expect(draft.dirty).toBe(false);
  });

  test("after a save the draft settles on the saved copy, not a clobber", () => {
    let draft = adoptServerRules(initialRulesDraft([]), [...RULES_SEED]);
    draft = editRulesText(draft, "  Only one rule  \n\n");
    const { rules, error } = savableRules(draft);
    expect(error).toBeNull();
    expect(rules).toEqual(["Only one rule"]);
    draft = savedRulesDraft(rules);
    expect(draft.text).toBe("Only one rule");
    expect(draft.dirty).toBe(false);
    // The post-save reload returns the same rows: nothing left to adopt.
    expect(adoptServerRules(draft, rules)).toBe(draft);
  });
});

describe("an empty rules list is never saved", () => {
  test("the editor refuses a blank textarea with a message, not a PATCH", () => {
    const draft = initialRulesDraft([]);
    expect(savableRules(draft)).toEqual({
      rules: [],
      error: "Add at least one rule before saving.",
    });
  });

  test("whitespace-only lines count as empty and are refused", () => {
    const draft = editRulesText(initialRulesDraft([...RULES_SEED]), "   \n \n\t\n");
    expect(parseRulesText(draft.text)).toEqual([]);
    expect(savableRules(draft).error).toBe("Add at least one rule before saving.");
  });

  test("the loaded rules still parse to their four lines", () => {
    expect(parseRulesText(RULES_SEED.join("\n"))).toEqual([...RULES_SEED]);
  });
});
