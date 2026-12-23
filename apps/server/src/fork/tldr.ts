/**
 * Fork: reads the block every agent is told to end its reply with, `**TL;DR**` followed by a
 * `Status:` and a `Needs from you:` line.
 */
export interface Tldr {
  readonly status: string;
  readonly needs: string;
  readonly hasAsk: boolean;
}

const HEADING = /^[\s>#*_-]*TL;?DR\b[\s:*_—–-]*(.*)$/i;
const LABEL =
  /^\s*(?<bullet>[-*+•]\s+)?[*_]*(?:(?<status>status)|needs?(?:\s+from)?\s+(?:you|dan))[*_]*\s*:[*_]*\s*(?<value>.*)$/i;
const BULLET = /^\s*(?:[-*+•]|\d+[.)])\s+/;
const FIELD_BULLET = /^[-*+•]\s/;
const FENCE = /^\s*(?:```|~~~)/;
const NO_ASK =
  /^(?:(?:absolutely )?nothing(?! (?:apart from|besides|beyond|except|other than)\b)|none|nil|n\/a)(?![\w-])|^no(?:pe)?(?: (?:further |more )?(?:action|decision|input)s?(?: (?:needed|required))?(?: (?:from you|right now|for now))?)?\s*(?:[.,;:!]\s|[.,;:!]*$)|^[-–—]?$/i;

/** Needs text that says the agent is not waiting: "nothing", "none, it is live", "n/a", "-", "". */
function isRealAsk(needs: string): boolean {
  return !NO_ASK.test(needs.replace(/^[\s("']+/, "").trim());
}

function stripMarkdown(line: string): string {
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|\s)\*(\S(?:[^*]*\S)?)\*(?=\W|$)/g, "$1$2")
    .trim();
}

function parseBlock(lines: ReadonlyArray<string>): Tldr | null {
  const fields: { status?: string[]; needs?: string[] } = {};
  let current: string[] | null = null;
  let labelIsBullet = false;
  let afterBlank = false;
  for (const line of lines) {
    if (line.trim() === "") {
      afterBlank = true;
      continue;
    }
    const label = LABEL.exec(line)?.groups;
    if (label) {
      const value = stripMarkdown(label.value ?? "");
      current = value === "" ? [] : [value];
      if (label.status) fields.status = current;
      else fields.needs = current;
      labelIsBullet = label.bullet !== undefined;
    } else if (current !== null) {
      const isBullet = BULLET.test(line);
      const indented = /^\s/.test(line);
      if (afterBlank && !indented && !(isBullet && !labelIsBullet) && current.length > 0) break;
      if (FIELD_BULLET.test(line) && labelIsBullet && current.length > 0) {
        // A sibling bullet such as "- **Next:** ..." is another field; "2. ..." is a second question.
        current = null;
      } else if (isBullet || current.length === 0) {
        current.push(stripMarkdown(line));
      } else {
        current.push(`${current.pop()} ${stripMarkdown(line)}`);
      }
    }
    afterBlank = false;
  }
  if (!fields.status && !fields.needs) return null;
  const needs = (fields.needs ?? []).join("\n");
  return { status: (fields.status ?? []).join("\n"), needs, hasAsk: isRealAsk(needs) };
}

/**
 * The last TL;DR block of a message, or null. Text after the block does not disqualify it, because
 * some projects require a closing block of their own there; one quoted in a code fence never counts.
 */
export function extractTldr(text: string): Tldr | null {
  const lines: string[] = [];
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) inFence = !inFence;
    else if (!inFence) lines.push(line);
  }
  let end = lines.length;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const heading = HEADING.exec(lines[index] ?? "");
    if (!heading) continue;
    const block = parseBlock([heading[1] ?? "", ...lines.slice(index + 1, end)]);
    if (block) return block;
    end = index;
  }
  return null;
}
