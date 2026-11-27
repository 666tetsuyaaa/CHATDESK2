// Turns a list written inside a sentence into bullet lines, for display only
// (the FAQ text is never changed). Students asked for requirements to show
// as a list instead of one long sentence.
//
//   "Bring: your COR, a valid ID, and two 1x1 photos."
//   -> "Bring:" + "- your COR" + "- a valid ID" + "- two 1x1 photos"
//
// Only a sentence with a lead-in ending in ":" and 3+ short items separated
// by ";" or by "," (with an optional final "and"/"or") is changed;
// everything else is left exactly as written.

const MAX_ITEM_LENGTH = 90;
const MIN_ITEMS = 3;

// A comma before a year belongs to the date ("January 4-9, 2027"), not the list.
const YEAR_COMMA = /,\s+(\d{4})\b/g;
const KEEP = "\u0000";

function splitItems(list: string): string[] | null {
  const body = list.trim().replace(/[.!]$/, "").replace(YEAR_COMMA, `${KEEP}$1`);
  let items: string[];
  if (body.includes("; ")) {
    items = body.split(/;\s+/);
  } else {
    // Commas inside parentheses (e.g. "(halal, vegetarian)") don't split.
    if (/\([^)]*,[^)]*\)/.test(body)) return null;
    items = body.split(/,\s+/);
  }
  items = items
    .map((item) => item.replace(/^(and|or)\s+/i, "").replaceAll(KEEP, ", ").trim())
    .filter(Boolean);
  if (items.length < MIN_ITEMS) return null;
  if (!body.includes(";")) {
    const words = (item: string) => item.split(/\s+/).length;
    // "..., better in English, Mathematics, Chemistry" is a list inside a
    // list item; splitting it would break the sentence, so leave it.
    if (items.some((item, i) => i > 0 && words(items[i - 1]) >= 6 && words(item) <= 2)) return null;
    // "Jasaan, Oroquieta and Panaon": the last two short names are two items.
    const last = items[items.length - 1].match(/^([A-Z][\w-]*(?: [A-Z][\w-]*)?) and ([A-Z][\w-]*(?: [A-Z][\w-]*)?)$/);
    if (last && !items.slice(0, -1).some((item) => / and /.test(item))) items.splice(-1, 1, last[1], last[2]);
  }
  if (items.some((item) => item.length > MAX_ITEM_LENGTH)) return null;
  return items;
}

function sentences(paragraph: string): string[] {
  // Split after ". " followed by a capital letter or digit; keep the period.
  return paragraph.split(/(?<=[.!?])\s+(?=[A-Z0-9(])/);
}

export function listifyAnswer(text: string): string {
  const out: string[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (!line.trim() || /^\s*(\d+[.)]|[-•*])\s+/.test(line)) {
      out.push(line);
      continue;
    }
    let pending: string[] = [];
    const flush = () => {
      if (pending.length) out.push(pending.join(" "));
      pending = [];
    };
    for (const sentence of sentences(line.trim())) {
      const colon = sentence.indexOf(": ");
      const items = colon > 0 && colon < 120 ? splitItems(sentence.slice(colon + 2)) : null;
      if (!items) {
        pending.push(sentence);
        continue;
      }
      flush();
      out.push(sentence.slice(0, colon + 1));
      for (const item of items) out.push(`- ${item.charAt(0).toUpperCase()}${item.slice(1)}`);
    }
    flush();
  }
  return out.join("\n");
}
