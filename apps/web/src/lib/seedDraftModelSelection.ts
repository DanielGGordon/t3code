import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ServerProvider } from "@t3tools/contracts/server";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  preferSoonestResettingSubscription,
  resolveNewThreadModelSelection,
} from "@t3tools/shared/usageLimits";

import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { readProject } from "../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../state/environments";
import { hasExplicitComposerModelSelection } from "./chatThreadActions";

/** Gives a draft that moved project or machine the model a new thread there would start with. */
export function seedDraftModelSelection(draftId: DraftId, projectRef: ScopedProjectRef): void {
  const store = useComposerDraftStore.getState();
  if (hasExplicitComposerModelSelection(store.getComposerDraft(draftId))) return;
  store.applyStickyState(draftId);
  const project = readProject(projectRef);
  const settings = readEnvironment(projectRef.environmentId)?.serverConfig?.settings;
  const providers = readEnvironmentProviders(projectRef.environmentId) ?? [];
  const projectSettings = settings
    ? resolveProjectSettings(settings, projectRef.projectId, project ?? undefined)
    : null;
  const defaultSelection = projectSettings
    ? projectSettings.settings.defaultModelSelection
    : (project?.defaultModelSelection ?? null);
  const stickyState = useComposerDraftStore.getState();
  const stickySelection = stickyState.stickyActiveProvider
    ? (stickyState.stickyModelSelectionByProvider[stickyState.stickyActiveProvider] ?? null)
    : null;
  const unconfiguredDefaultSelection =
    stickyState.stickyActiveProvider !== null || !settings
      ? null
      : resolveProjectDefaultProviderModelSelection(providers, settings, projectRef.projectId);
  const resolution = resolveNewThreadModelSelection({
    defaultSelection: defaultSelection ?? unconfiguredDefaultSelection,
    fallbackSelection: settings?.fallbackModelSelection ?? null,
    providers,
    ...(settings ? { settings } : {}),
    projectId: projectRef.projectId,
    now: Date.now(),
  });
  // Fork: a Claude or Codex draft starts on the subscription that resets soonest.
  const selection =
    (settings && !resolution.fallback
      ? preferSoonestResettingSubscription({
          selection: defaultSelection ?? stickySelection ?? unconfiguredDefaultSelection,
          providers,
          settings,
          projectId: projectRef.projectId,
          now: Date.now(),
          remembered: stickyState.stickyModelSelectionByProvider,
          sameDriver: projectSettings?.sources.defaultModelSelection === "project",
        })
      : null) ?? (resolution.fallback ? resolution.selection : defaultSelection);
  if (selection) store.setModelSelection(draftId, selection, { replaceOptions: true });
}

/**
 * Fork: moves a draft nobody picked a model for onto the subscription that resets soonest now.
 * A draft can sit open across a weekly reset, or open before its usage arrives.
 */
export function rebalanceDraftSubscription(
  draftId: DraftId,
  projectRef: ScopedProjectRef,
  providers: readonly ServerProvider[],
  now: number,
): void {
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(draftId);
  if (!draft?.activeProvider || hasExplicitComposerModelSelection(draft)) return;
  const settings = readEnvironment(projectRef.environmentId)?.serverConfig?.settings;
  if (!settings) return;
  const project = readProject(projectRef);
  const projectSettings = resolveProjectSettings(
    settings,
    projectRef.projectId,
    project ?? undefined,
  );
  const selection = preferSoonestResettingSubscription({
    selection: draft.modelSelectionByProvider[draft.activeProvider] ?? null,
    providers,
    settings,
    projectId: projectRef.projectId,
    now,
    remembered: store.stickyModelSelectionByProvider,
    sameDriver: projectSettings.sources.defaultModelSelection === "project",
  });
  if (selection) store.setModelSelection(draftId, selection, { replaceOptions: true });
}
