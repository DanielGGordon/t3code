import { useAtomValue } from "@effect/atom-react";
import { ASKS_DEFAULT_HOURS } from "@t3tools/contracts/asks";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { part, plural, useGT } from "gt-react";
import { MessageCircleQuestionIcon } from "lucide-react";

import { useClientSettings } from "../../hooks/useSettings";
import { asksAtom } from "../../state/asks";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";

function OpenAsksItem() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const result = useAtomValue(asksAtom(ASKS_DEFAULT_HOURS));
  const count = AsyncResult.getOrElse(result, () => null)?.rows.filter((row) => row.hasAsk).length;
  const label = count
    ? gt`${plural({ count }, { one: part`${{ count }} thread needs you`, other: part`${{ count }} threads need you` })}`
    : gt`Needs you`;
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={label}
            size={count ? "default" : "icon"}
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              void navigate({ to: "/asks" });
            }}
          >
            <MessageCircleQuestionIcon />
            {count ? <span className="tabular-nums">{count}</span> : null}
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}

/** Fork: opens `/asks` and counts the open ones. Nothing is fetched while the setting is off. */
export function SidebarAsksItem() {
  return useClientSettings((settings) => settings.asksPageEnabled) ? <OpenAsksItem /> : null;
}
