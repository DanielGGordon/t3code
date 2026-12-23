import { expect, it } from "@effect/vitest";

import { extractTldr } from "./tldr.ts";

const block = (needs: string) => `**TL;DR**\n- **Status:** done\n- **Needs from you:** ${needs}`;

it("reads bold, plain and heading-style blocks and strips the markdown", () => {
  expect(
    extractTldr(
      "Long answer.\n\n**TL;DR**\n- **Status:** done, [PR 12](https://x.test/12) merged\n- **Needs from you:** pick **A** or `B`",
    ),
  ).toEqual({ status: "done, PR 12 merged", needs: "pick A or B", hasAsk: true });
  expect(extractTldr("## TL;DR\nStatus: blocked\nNeeds from you: a new API key")).toEqual({
    status: "blocked",
    needs: "a new API key",
    hasAsk: true,
  });
  expect(extractTldr("TLDR:\r\n* **Status**: waiting\r\n* **Needs you**: merge it")).toEqual({
    status: "waiting",
    needs: "merge it",
    hasAsk: true,
  });
});

it("keeps a wrapped line and a list of options, and stops at another field", () => {
  const tldr = extractTldr(
    "**TL;DR**\n- **Status:** ready\n- **Needs from you:** choose one:\n  - keep it\n  - drop it\n- **Next:** I ship it",
  );
  expect(tldr?.needs).toBe("choose one:\n- keep it\n- drop it");
  expect(extractTldr(`${block("1. Before 7 am?")}\n2. Cancel on rain?\n- **Next:** x`)?.needs).toBe(
    "1. Before 7 am?\n2. Cancel on rain?",
  );
});

it.each([
  "nothing",
  "Nothing.",
  "nothing, it is live",
  "Nothing. The redeploy can wait until tomorrow.",
  "**None**",
  "n/a",
  "no",
  "No, all merged.",
  "No action needed.",
  "No further action needed from you.",
  "Absolutely nothing.",
  "-",
  "",
])("%j is not an ask", (needs) => {
  expect(extractTldr(block(needs))).toMatchObject({ status: "done", hasAsk: false });
});

it.each([
  "say yes to merge",
  "No decision on the port yet: 80 or 81?",
  "none-of-the-above or A?",
  "Nothing beyond a yes or no on the port.",
])("%j is an ask", (needs) => {
  expect(extractTldr(block(needs))?.hasAsk).toBe(true);
});

it("the last TL;DR wins, and text after it does not disqualify it or leak into it", () => {
  expect(
    extractTldr(`${block("old ask")}\n\nMore work.\n\n${block("new ask")}\n\nCustomer block: hi`),
  ).toEqual({ status: "done", needs: "new ask", hasAsk: true });
});

it("ignores a TL;DR quoted in a code fence, a prose mention, and a message without one", () => {
  expect(extractTldr(`Use this:\n\`\`\`\n${block("x")}\n\`\`\``)).toBeNull();
  expect(extractTldr(`${block("real ask")}\n\nTL;DR blocks are required.`)?.needs).toBe("real ask");
  expect(extractTldr("All done.")).toBeNull();
});
