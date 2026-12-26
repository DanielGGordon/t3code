import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { newMessageId } from "../../lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";

/** Sent to the agent as written, so they stay English. */
const REPLIES = ["Yes, do it", "Merge it", "Continue"] as const;
const DISARM_AFTER_MS = 5_000;
/** A second tap sooner than this is the same double tap, not a confirmation. */
const CONFIRM_AFTER_MS = 400;

interface ArmedReply {
  readonly text: string;
  readonly at: number;
}

/** Quick replies to an ask. The first tap arms one, only a second tap on it sends. */
export function AskReplies({
  environmentId,
  threadId,
  onSent,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const canSend = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn);
  const [armed, setArmed] = useState<ArmedReply | null>(null);
  const [phase, setPhase] = useState<"idle" | "sending" | "sent">("idle");
  const sendInFlight = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the disarm timer is external to React
  useEffect(() => {
    if (armed === null) return;
    const timer = setTimeout(() => setArmed(null), DISARM_AFTER_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  if (!canSend) return null;
  if (phase === "sent") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        <T>Reply sent.</T>
      </p>
    );
  }

  const send = async (text: string) => {
    if (sendInFlight.current) return;
    sendInFlight.current = true;
    setArmed(null);
    setPhase("sending");
    const result = await startTurn({
      environmentId,
      input: {
        threadId: ThreadId.make(threadId),
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        // Only read when the turn creates a thread; this one keeps the modes it has.
        runtimeMode: "approval-required",
        interactionMode: "default",
      },
    });
    sendInFlight.current = false;
    if (result._tag === "Failure") {
      setPhase("idle");
      return;
    }
    setPhase("sent");
    onSent();
  };

  const tap = (text: string, at: number) => {
    if (armed?.text !== text) setArmed({ text, at });
    else if (at - armed.at >= CONFIRM_AFTER_MS) void send(text);
  };

  return (
    <div className="flex flex-wrap gap-2">
      {REPLIES.map((text) => (
        <Button
          key={text}
          size="sm"
          variant={armed?.text === text ? "default" : "outline"}
          disabled={phase === "sending"}
          onClick={(event) => tap(text, event.timeStamp)}
        >
          {armed?.text === text ? gt`Send “${{ text }}”? Tap again` : text}
        </Button>
      ))}
    </div>
  );
}
