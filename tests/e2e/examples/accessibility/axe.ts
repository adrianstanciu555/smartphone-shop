import AxeBuilder from "@axe-core/playwright";
import type { Result } from "axe-core";
import { test as base } from "../../src/fixtures";

/** axe-core tags for WCAG 2.0, 2.1 and 2.2 level A and AA rules. */
export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

export type Violation = { rule: string; impact: string; help: string; targets: string[] };

/** Short, readable form of axe violations, so a failing toEqual([]) shows rule, impact and elements. */
export function summarize(violations: Result[]): Violation[] {
  return violations.map((v) => ({
    rule: v.id,
    impact: v.impact ?? "unknown",
    help: v.help,
    targets: v.nodes.map((node) => node.target.join(" ")),
  }));
}

type A11yFixtures = {
  /** Runs axe on the current page with the shared WCAG configuration and attaches the full results to the report. */
  scanA11y: () => Promise<Violation[]>;
};

export const test = base.extend<A11yFixtures>({
  scanA11y: async ({ page }, use, testInfo) => {
    await use(async () => {
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      await testInfo.attach("axe-results", { body: JSON.stringify(results, null, 2), contentType: "application/json" });
      return summarize(results.violations);
    });
  },
});

export { expect } from "../../src/fixtures";
