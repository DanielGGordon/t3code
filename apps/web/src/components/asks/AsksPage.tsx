import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { ASKS_DEFAULT_HOURS, type AskRow } from "@t3tools/contracts/asks";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { isElectron } from "../../env";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { asksAtom } from "../../state/asks";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { DiscoveryList } from "../ui/discovery-list";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { ScrollArea } from "../ui/scroll-area";
import { SidebarInset } from "../ui/sidebar";
import { Skeleton } from "../ui/skeleton";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { AskReplies } from "./AskReplies";

const LONG_WINDOW_HOURS = 14 * 24;

function AskRowMeta({ row }: { readonly row: AskRow }) {
  const answered = useRelativeTimeState(row.answeredAt);
  return (
    <div className="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
      <span className="min-w-0 truncate">
        {row.projectTitle ? (
          <span className="font-medium text-foreground/80">{row.projectTitle}</span>
        ) : null}
        {row.projectTitle ? " · " : null}
        {row.threadTitle}
      </span>
      <span className="ml-auto flex shrink-0 gap-2">
        {row.settled ? (
          <span>
            <T context="a thread that was moved out of the active list">Settled</T>
          </span>
        ) : null}
        {answered.status === "relative" ? (
          <time dateTime={row.answeredAt}>{answered.label}</time>
        ) : null}
      </span>
    </div>
  );
}

function AskListRow({
  row,
  environmentId,
  onReplied,
}: {
  readonly row: AskRow;
  readonly environmentId: EnvironmentId;
  readonly onReplied: () => void;
}) {
  return (
    <div className="flex flex-col">
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams({ environmentId, threadId: ThreadId.make(row.threadId) })}
        className="flex flex-col gap-1.5 px-4 py-3 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <AskRowMeta row={row} />
        {row.hasAsk ? (
          <p className="text-base font-medium wrap-anywhere whitespace-pre-line text-foreground">
            {row.needs}
          </p>
        ) : null}
        {row.status ? (
          <p className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">{row.status}</p>
        ) : null}
      </Link>
      {row.hasAsk ? (
        <div className="px-4 pb-3">
          <AskReplies environmentId={environmentId} threadId={row.threadId} onSent={onReplied} />
        </div>
      ) : null}
    </div>
  );
}

function AskLists({
  rows,
  environmentId,
  onReplied,
}: {
  readonly rows: ReadonlyArray<AskRow>;
  readonly environmentId: EnvironmentId;
  readonly onReplied: () => void;
}) {
  const [showQuiet, setShowQuiet] = useState(false);
  const asks = rows.filter((row) => row.hasAsk);
  const quiet = rows.filter((row) => !row.hasAsk);
  return (
    <>
      {asks.length === 0 ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>
              <T>Nothing is waiting on you.</T>
            </EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <DiscoveryList>
          {asks.map((row) => (
            <AskListRow
              key={row.threadId}
              row={row}
              environmentId={environmentId}
              onReplied={onReplied}
            />
          ))}
        </DiscoveryList>
      )}
      {quiet.length > 0 ? (
        <section className="flex flex-col gap-2">
          <CollapsibleSectionHeader
            expanded={showQuiet}
            onClick={() => setShowQuiet((shown) => !shown)}
          >
            <T>
              Nothing needed (<Var>{quiet.length}</Var>)
            </T>
          </CollapsibleSectionHeader>
          {showQuiet ? (
            <DiscoveryList>
              {quiet.map((row) => (
                <AskListRow
                  key={row.threadId}
                  row={row}
                  environmentId={environmentId}
                  onReplied={onReplied}
                />
              ))}
            </DiscoveryList>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

function AsksUnavailable({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>
          <T>Could not load what is waiting on you.</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>Check the connection to your server, then try again.</T>
        </EmptyDescription>
      </EmptyHeader>
      <Button variant="outline" onClick={onRetry}>
        <T>Try again</T>
      </Button>
    </Empty>
  );
}

/** Fork: what agents are waiting on the user for, from the TL;DR that ends each thread. */
export function AsksPage() {
  const gt = useGT();
  const [hours, setHours] = useState(ASKS_DEFAULT_HOURS);
  const atom = asksAtom(hours);
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const environmentId = usePrimaryEnvironmentId();
  const asks = AsyncResult.getOrElse(result, () => null);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Asks breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T context="page listing what agents are waiting on the user for">Needs you</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <ToggleGroup
            aria-label={gt`How far back to look`}
            value={[String(hours)]}
            onValueChange={([value]) => {
              if (value !== undefined) setHours(Number(value));
            }}
          >
            <Toggle value={String(ASKS_DEFAULT_HOURS)}>
              <T>3 days</T>
            </Toggle>
            <Toggle value={String(LONG_WINDOW_HOURS)}>
              <T>14 days</T>
            </Toggle>
          </ToggleGroup>
        </WorkspacePageHeader>
        <ScrollArea className="min-h-0 flex-1">
          <WorkspacePageContainer>
            {asks !== null && environmentId !== null ? (
              <AskLists rows={asks.rows} environmentId={environmentId} onReplied={refresh} />
            ) : result._tag === "Failure" ? (
              <AsksUnavailable onRetry={refresh} />
            ) : (
              <Skeleton className="h-24 w-full" />
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </SidebarInset>
  );
}
