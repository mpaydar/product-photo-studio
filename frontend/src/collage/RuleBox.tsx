import { Icon } from "../studio/ui";
import { ruleLine, ruleLink, whyLine, type Broken, type Rule } from "./rules";

const BOX = "rounded-control note-card p-3 text-sm";

/** The rule's "why this matters" line, on its own line under the rule sentence. Nothing when it has none. */
export function RuleWhy({ rule }: { rule: Rule }) {
  const why = whyLine(rule);
  if (!why) return null;
  return <span className="block mt-1 font-normal">{why.label && <span className="font-semibold">{why.label} </span>}{why.text}</span>;
}

/** "No contact details: it has a phone number." The rule in its own words, and for contact rules what was found. */
function bullet(b: Broken): string {
  // Short in a list: "No contact details", as the heading already says these are picture rules
  const words = b.rule.rule.replace(/ in pictures$/, "");
  const rule = words.charAt(0).toUpperCase() + words.slice(1);
  const why = whyLine(b.rule)?.text;
  if (!b.rule.applies_to.includes("contact")) return why ? `${rule}: ${why}` : `${rule}.`;
  const found = b.what.replace(/^This \w+ /, "it ").replace(/\.$/, "");
  return `${rule}: ${found.charAt(0).toLowerCase()}${found.slice(1)}.${why ? ` ${why}` : ""}`;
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
        <span className="font-semibold text-warn"><Icon name="warn" className="inline size-4 -mt-0.5 mr-1" />{ruleLine(b)}</span> {b.what}
        <RuleWhy rule={b.rule} />{" "}
        <a href={b.rule.url} target="_blank" rel="noopener noreferrer" className="rounded underline underline-offset-2 whitespace-nowrap relative after:absolute after:-inset-y-3.5 after:inset-x-0 after:content-[''] outline-none focus-visible:ring-2 focus-visible:ring-accent">{ruleLink(b.rule)}</a>
      </p>
    );
  }
  const first = broken[0].rule;
  return (
    <div className={`${BOX} space-y-1`}>
      <p><span className="font-semibold text-warn"><Icon name="warn" className="inline size-4 -mt-0.5 mr-1" />eBay&apos;s picture rules:</span> {subject} breaks {broken.length} of them.</p>
      <ul className="list-disc pl-5">
        {broken.map((b) => <li key={b.rule.id}>{bullet(b)}</li>)}
      </ul>
      <a href={first.url} target="_blank" rel="noopener noreferrer" className="rounded underline underline-offset-2 relative after:absolute after:-inset-y-3.5 after:inset-x-0 after:content-[''] outline-none focus-visible:ring-2 focus-visible:ring-accent">{ruleLink(first).replace("the rule", "the rules")}</a>
    </div>
  );
}
