import { ruleLine, ruleLink, type Broken } from "./rules";

const BOX = "rounded-control bg-[#fff1c7] text-[#8a3b12] p-3 text-sm";

/** "No contact details: it has a phone number." The rule in its own words, and for contact rules what was found. */
function bullet(b: Broken): string {
  // Short in a list: "No contact details", as the heading already says these are picture rules
  const words = b.rule.rule.replace(/ in pictures$/, "");
  const rule = words.charAt(0).toUpperCase() + words.slice(1);
  if (!b.rule.applies_to.includes("contact")) return `${rule}.`;
  const found = b.what.replace(/^This \w+ /, "it ").replace(/\.$/, "");
  return `${rule}: ${found.charAt(0).toLowerCase()}${found.slice(1)}.`;
}

/**
 * The official rules a picture breaks, in one calm box (never red, never blocking). One rule keeps its single
 * sentence; more become "eBay's picture rules: this text breaks 2 of them." with one line each.
 */
export function RuleBox({ broken, subject }: { broken: Broken[]; subject: string }) {
  if (broken.length === 0) return null;
  if (broken.length === 1) {
    const b = broken[0];
    return (
      <p className={BOX}>
        {ruleLine(b)} {b.what}{" "}
        <a href={b.rule.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 whitespace-nowrap">{ruleLink(b.rule)}</a>
      </p>
    );
  }
  const first = broken[0].rule;
  return (
    <div className={`${BOX} space-y-1`}>
      <p>eBay&apos;s picture rules: {subject} breaks {broken.length} of them.</p>
      <ul className="list-disc pl-5">
        {broken.map((b) => <li key={b.rule.id}>{bullet(b)}</li>)}
      </ul>
      <a href={first.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{ruleLink(first).replace("the rule", "the rules")}</a>
    </div>
  );
}
