import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Migrator from "effect/sql/Migrator";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import { reconciledLedgerHistory, reconcileMigrationLedger } from "./reconcileMigrationLedger.ts";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Ref from "effect/Ref";
import * as CliError from "effect/cli/CliError";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import {
  DATABASE_MIGRATIONS_FINISHED_MESSAGE,
  DATABASE_MIGRATIONS_STARTED_MESSAGE,
  formatDatabaseMigrationProgress,
} from "@t3tools/shared/databaseMigrationLog";
import {
  reconciledV2PreviewHistory,
  reconcileV2PreviewMigration,
} from "./reconcileV2PreviewMigration.ts";

export const migrationEntries = [
  [1, "OrchestrationEvents", () => import("./Migrations/001_OrchestrationEvents.ts")],
  [
    2,
    "OrchestrationCommandReceipts",
    () => import("./Migrations/002_OrchestrationCommandReceipts.ts"),
  ],
  [3, "CheckpointDiffBlobs", () => import("./Migrations/003_CheckpointDiffBlobs.ts")],
  [4, "ProviderSessionRuntime", () => import("./Migrations/004_ProviderSessionRuntime.ts")],
  [5, "Projections", () => import("./Migrations/005_Projections.ts")],
  [
    6,
    "ProjectionThreadSessionRuntimeModeColumns",
    () => import("./Migrations/006_ProjectionThreadSessionRuntimeModeColumns.ts"),
  ],
  [
    7,
    "ProjectionThreadMessageAttachments",
    () => import("./Migrations/007_ProjectionThreadMessageAttachments.ts"),
  ],
  [
    8,
    "ProjectionThreadActivitySequence",
    () => import("./Migrations/008_ProjectionThreadActivitySequence.ts"),
  ],
  [9, "ProviderSessionRuntimeMode", () => import("./Migrations/009_ProviderSessionRuntimeMode.ts")],
  [
    10,
    "ProjectionThreadsRuntimeMode",
    () => import("./Migrations/010_ProjectionThreadsRuntimeMode.ts"),
  ],
  [
    11,
    "OrchestrationThreadCreatedRuntimeMode",
    () => import("./Migrations/011_OrchestrationThreadCreatedRuntimeMode.ts"),
  ],
  [
    12,
    "ProjectionThreadsInteractionMode",
    () => import("./Migrations/012_ProjectionThreadsInteractionMode.ts"),
  ],
  [
    13,
    "ProjectionThreadProposedPlans",
    () => import("./Migrations/013_ProjectionThreadProposedPlans.ts"),
  ],
  [
    14,
    "ProjectionThreadProposedPlanImplementation",
    () => import("./Migrations/014_ProjectionThreadProposedPlanImplementation.ts"),
  ],
  [
    15,
    "ProjectionTurnsSourceProposedPlan",
    () => import("./Migrations/015_ProjectionTurnsSourceProposedPlan.ts"),
  ],
  [
    16,
    "CanonicalizeModelSelections",
    () => import("./Migrations/016_CanonicalizeModelSelections.ts"),
  ],
  [
    17,
    "ProjectionThreadsArchivedAt",
    () => import("./Migrations/017_ProjectionThreadsArchivedAt.ts"),
  ],
  [
    18,
    "ProjectionThreadsArchivedAtIndex",
    () => import("./Migrations/018_ProjectionThreadsArchivedAtIndex.ts"),
  ],
  [
    19,
    "ProjectionSnapshotLookupIndexes",
    () => import("./Migrations/019_ProjectionSnapshotLookupIndexes.ts"),
  ],
  [20, "AuthAccessManagement", () => import("./Migrations/020_AuthAccessManagement.ts")],
  [21, "AuthSessionClientMetadata", () => import("./Migrations/021_AuthSessionClientMetadata.ts")],
  [
    22,
    "AuthSessionLastConnectedAt",
    () => import("./Migrations/022_AuthSessionLastConnectedAt.ts"),
  ],
  [
    23,
    "ProjectionThreadShellSummary",
    () => import("./Migrations/023_ProjectionThreadShellSummary.ts"),
  ],
  [
    24,
    "BackfillProjectionThreadShellSummary",
    () => import("./Migrations/024_BackfillProjectionThreadShellSummary.ts"),
  ],
  [
    25,
    "CleanupInvalidProjectionPendingApprovals",
    () => import("./Migrations/025_CleanupInvalidProjectionPendingApprovals.ts"),
  ],
  [
    26,
    "CanonicalizeModelSelectionOptions",
    () => import("./Migrations/026_CanonicalizeModelSelectionOptions.ts"),
  ],
  [
    27,
    "ProviderSessionRuntimeInstanceId",
    () => import("./Migrations/027_ProviderSessionRuntimeInstanceId.ts"),
  ],
  [
    28,
    "ProjectionThreadSessionInstanceId",
    () => import("./Migrations/028_ProjectionThreadSessionInstanceId.ts"),
  ],
  [
    29,
    "ProjectionThreadDetailOrderingIndexes",
    () => import("./Migrations/029_ProjectionThreadDetailOrderingIndexes.ts"),
  ],
  [
    30,
    "ProjectionThreadShellArchiveIndexes",
    () => import("./Migrations/030_ProjectionThreadShellArchiveIndexes.ts"),
  ],
  [31, "AuthAuthorizationScopes", () => import("./Migrations/031_AuthAuthorizationScopes.ts")],
  [
    32,
    "AuthPairingProofKeyThumbprint",
    () => import("./Migrations/032_AuthPairingProofKeyThumbprint.ts"),
  ],
  // FORK OFFSET: the Migrator skips ids <= the recorded max without comparing names, and
  // prod recorded the fork's 033 first. Upstream 33..61 run at +1, 062+ at +4 (after fork
  // 63..65); file names keep upstream's numbers. Never renumber the fork's 033. See
  // UPSTREAM_DIVERGENCE.md and Migrations/034_035_ForkMigrationOffset.test.ts.
  [
    33,
    "ProjectionThreadRestartRequest",
    () => import("./Migrations/033_ProjectionThreadRestartRequest.ts"),
  ],
  // Upstream ids 33..61 shifted +1 (fork offset; see above).
  [34, "ProjectionThreadsSettled", () => import("./Migrations/034_ProjectionThreadsSettled.ts")],
  [35, "ProjectionThreadsSnoozed", () => import("./Migrations/035_ProjectionThreadsSnoozed.ts")],
  [
    36,
    "ProjectionThreadTitleRegeneration",
    () => import("./Migrations/035_ProjectionThreadTitleRegeneration.ts"),
  ],
  [37, "ProjectionThreadsPinned", () => import("./Migrations/036_ProjectionThreadsPinned.ts")],
  [
    38,
    "ProjectionTurnsKeysetIndex",
    () => import("./Migrations/037_ProjectionTurnsKeysetIndex.ts"),
  ],
  [
    39,
    "ProjectionThreadsPinOrderKey",
    () => import("./Migrations/038_ProjectionThreadsPinOrderKey.ts"),
  ],
  [
    40,
    "ProjectionProjectsDefaultThreadEnvMode",
    () => import("./Migrations/039_ProjectionProjectsDefaultThreadEnvMode.ts"),
  ],
  [
    41,
    "ProjectionProjectFaviconPath",
    () => import("./Migrations/040_ProjectionProjectFaviconPath.ts"),
  ],
  [
    42,
    "AuthSessionClientConnection",
    () => import("./Migrations/041_AuthSessionClientConnection.ts"),
  ],
  [
    43,
    "ProjectionThreadLinkedPullRequest",
    () => import("./Migrations/042_ProjectionThreadLinkedPullRequest.ts"),
  ],
  [
    44,
    "ProjectionThreadsUnsettledAt",
    () => import("./Migrations/043_ProjectionThreadsUnsettledAt.ts"),
  ],
  [
    45,
    "ClearAutomaticProjectModelDefaults",
    () => import("./Migrations/044_ClearAutomaticProjectModelDefaults.ts"),
  ],
  [
    46,
    "ProjectionProjectsAutoPull",
    () => import("./Migrations/045_ProjectionProjectsAutoPull.ts"),
  ],
  [
    47,
    "RepairAutomaticSettlementTimestamps",
    () => import("./Migrations/046_RepairAutomaticSettlementTimestamps.ts"),
  ],
  [48, "ProjectionProjectIcon", () => import("./Migrations/047_ProjectionProjectIcon.ts")],
  [
    49,
    "ProjectionThreadBranchPullRequest",
    () => import("./Migrations/048_ProjectionThreadBranchPullRequest.ts"),
  ],
  [
    50,
    "ProjectionThreadsActiveOrderKey",
    () => import("./Migrations/049_ProjectionThreadsActiveOrderKey.ts"),
  ],
  [
    51,
    "ProjectionThreadPullRequests",
    () => import("./Migrations/050_ProjectionThreadPullRequests.ts"),
  ],
  [
    52,
    "ProjectionThreadMessageContext",
    () => import("./Migrations/051_ProjectionThreadMessageContext.ts"),
  ],
  [
    53,
    "ProjectionThreadTitleState",
    () => import("./Migrations/052_ProjectionThreadTitleState.ts"),
  ],
  [54, "PullRequestFilesViewed", () => import("./Migrations/053_PullRequestFilesViewed.ts")],
  [
    55,
    "ProjectionThreadsAutoSettleDisabledAt",
    () => import("./Migrations/054_ProjectionThreadsAutoSettleDisabledAt.ts"),
  ],
  // Upstream 55. Released as 53 and 54 in upstream V2 previews; reconcileV2PreviewMigration
  // preserves their ledger (a no-op on fork databases, which never ran a preview).
  // Preserve this migration's schema. Future V2 schema changes need new migrations.
  [56, "OrchestrationV2", () => import("./Migrations/055_OrchestrationV2.ts")],
  [
    57,
    "RemoveRedundantProjectionIndexes",
    () => import("./Migrations/056_RemoveRedundantProjectionIndexes.ts"),
  ],
  [58, "ScheduledTaskWebhooks", () => import("./Migrations/057_ScheduledTaskWebhooks.ts")],
  [59, "WebhookRelayDeliveries", () => import("./Migrations/058_WebhookRelayDeliveries.ts")],
  [60, "McpAppModelContext", () => import("./Migrations/059_McpAppModelContext.ts")],
  [
    61,
    "ThreadSnapshotWindowIndexes",
    () => import("./Migrations/060_ThreadSnapshotWindowIndexes.ts"),
  ],
  [62, "PullRequestReviewGuides", () => import("./Migrations/061_PullRequestReviewGuides.ts")],
  // Fork-only (63-65), recorded on production; upstream's 062+ shift +4 to 66+.
  [63, "AuthSessionClientIps", () => import("./Migrations/063_AuthSessionClientIps.ts")],
  [64, "TwoFactor", () => import("./Migrations/064_TwoFactor.ts")],
  [65, "Notifications", () => import("./Migrations/065_Notifications.ts")],
  // Upstream 062+ at +4.
  [66, "ThreadFailureLookupIndex", () => import("./Migrations/062_ThreadFailureLookupIndex.ts")],
  [67, "DropUnusedV1Projections", () => import("./Migrations/063_DropUnusedV1Projections.ts")],
  [
    68,
    "CanonicalizeThreadPullRequestLinks",
    () => import("./Migrations/064_CanonicalizeThreadPullRequestLinks.ts"),
  ],
  [69, "CodexUsageNativeTurnIndex", () => import("./Migrations/065_CodexUsageNativeTurnIndex.ts")],
  [
    70,
    "RepairClientSettlementTimestamps",
    () => import("./Migrations/066_RepairClientSettlementTimestamps.ts"),
  ],
  [71, "WebhookDedupe", () => import("./Migrations/067_WebhookDedupe.ts")],
  [72, "ShellStopRequestIndex", () => import("./Migrations/068_ShellStopRequestIndex.ts")],
  [73, "ThreadMessageSearch", () => import("./Migrations/069_ThreadMessageSearch.ts")],
  [74, "PeerLinks", () => import("./Migrations/070_PeerLinks.ts")],
  [75, "PeerLinkFence", () => import("./Migrations/071_PeerLinkFence.ts")],
  [76, "WaitingLinkRequestIndex", () => import("./Migrations/072_WaitingLinkRequestIndex.ts")],
  [77, "ActiveTurnItemIndexes", () => import("./Migrations/073_ActiveTurnItemIndexes.ts")],
  [
    78,
    "ExcludeAttachmentPlaceholdersFromSearch",
    () => import("./Migrations/074_ExcludeAttachmentPlaceholdersFromSearch.ts"),
  ],
  [79, "SubagentDeliveryState", () => import("./Migrations/075_SubagentDeliveryState.ts")],
  [
    80,
    "ProjectionProjectsPinArchive",
    () => import("./Migrations/076_ProjectionProjectsPinArchive.ts"),
  ],
  [
    81,
    "RepairBooleanSettledOverride",
    () => import("./Migrations/077_RepairBooleanSettledOverride.ts"),
  ],
  [
    82,
    "DropOrchestrationEventCorrelationIndex",
    () => import("./Migrations/078_DropOrchestrationEventCorrelationIndex.ts"),
  ],
  [83, "DelegatedRecoveryIndexes", () => import("./Migrations/079_DelegatedRecoveryIndexes.ts")],
  [84, "ScheduledTaskThreadMode", () => import("./Migrations/080_ScheduledTaskThreadMode.ts")],
  [
    85,
    "ProjectionMessageSearchText",
    () => import("./Migrations/081_ProjectionMessageSearchText.ts"),
  ],
  [86, "TurnItemConversationIndex", () => import("./Migrations/082_TurnItemConversationIndex.ts")],
  [87, "CommandReadIndexes", () => import("./Migrations/083_CommandReadIndexes.ts")],
  [88, "LastExecutedRunIndex", () => import("./Migrations/084_LastExecutedRunIndex.ts")],
  [89, "TurnItemCounts", () => import("./Migrations/085_TurnItemCounts.ts")],
  [90, "QueuedTurnInputIndex", () => import("./Migrations/086_QueuedTurnInputIndex.ts")],
  [
    91,
    "ProjectionProjectsCustomTitle",
    () => import("./Migrations/087_ProjectionProjectsCustomTitle.ts"),
  ],
  [92, "TurnItemTypeStatusIndex", () => import("./Migrations/088_TurnItemTypeStatusIndex.ts")],
  [93, "ShellThreadReadIndexes", () => import("./Migrations/089_ShellThreadReadIndexes.ts")],
  [94, "AuthConnectDevices", () => import("./Migrations/090_AuthConnectDevices.ts")],
  [95, "AuthConnectDeniedRequests", () => import("./Migrations/091_AuthConnectDeniedRequests.ts")],
  [
    96,
    "QueuedTurnInputIndexJsonValid",
    () => import("./Migrations/092_QueuedTurnInputIndexJsonValid.ts"),
  ],
  [97, "ProviderTurnAttemptIndex", () => import("./Migrations/093_ProviderTurnAttemptIndex.ts")],
  [
    98,
    "TurnItemMessageOrdinalIndex",
    () => import("./Migrations/094_TurnItemMessageOrdinalIndex.ts"),
  ],
  [99, "TurnItemInlineWorkOutput", () => import("./Migrations/095_TurnItemInlineWorkOutput.ts")],
  [
    100,
    "RepairStaleTitleRegeneration",
    () => import("./Migrations/096_RepairStaleTitleRegeneration.ts"),
  ],
  [101, "IssueTrackerBindings", () => import("./Migrations/097_IssueTrackerBindings.ts")],
  [102, "ActiveShellIndexIndexes", () => import("./Migrations/098_ActiveShellIndexIndexes.ts")],
  [103, "BackgroundRecoveryIndexes", () => import("./Migrations/099_BackgroundRecoveryIndexes.ts")],
  [104, "TurnStartReadIndexes", () => import("./Migrations/100_TurnStartReadIndexes.ts")],
  [105, "DelegatedTaskReadIndexes", () => import("./Migrations/101_DelegatedTaskReadIndexes.ts")],
  [106, "ThreadItemCounts", () => import("./Migrations/102_ThreadItemCounts.ts")],
  [
    107,
    "IssueTrackerAdditionalScopes",
    () => import("./Migrations/103_IssueTrackerAdditionalScopes.ts"),
  ],
  [
    108,
    "ProjectionProjectsTrackedFolders",
    () => import("./Migrations/104_ProjectionProjectsTrackedFolders.ts"),
  ],
  [109, "TaskFolders", () => import("./Migrations/105_TaskFolders.ts")],
  [110, "WorktreePathKeyIndex", () => import("./Migrations/106_WorktreePathKeyIndex.ts")],
  [111, "DeferredSlashCommandIndex", () => import("./Migrations/107_DeferredSlashCommandIndex.ts")],
  [112, "AgentFeedback", () => import("./Migrations/108_AgentFeedback.ts")],
  [113, "IssueTrackerAccounts", () => import("./Migrations/109_IssueTrackerAccounts.ts")],
  [114, "Workflows", () => import("./Migrations/110_Workflows.ts")],
  [115, "SupersededRunAttemptIndex", () => import("./Migrations/111_SupersededRunAttemptIndex.ts")],
  [116, "LayoutCommandApprovals", () => import("./Migrations/112_LayoutCommandApprovals.ts")],
  [117, "WorkflowSkippedRuns", () => import("./Migrations/113_WorkflowSkippedRuns.ts")],
  [118, "WorkflowRunIndexes", () => import("./Migrations/114_WorkflowRunIndexes.ts")],
  [119, "WorkflowRunTags", () => import("./Migrations/115_WorkflowRunTags.ts")],
  [120, "ForkHistoryMembership", () => import("./Migrations/116_ForkHistoryMembership.ts")],
  [121, "WorkflowMailSender", () => import("./Migrations/117_WorkflowMailSender.ts")],
  [122, "WorkflowPools", () => import("./Migrations/118_WorkflowPools.ts")],
  [123, "WorkflowRunSubject", () => import("./Migrations/119_WorkflowRunSubject.ts")],
  [
    124,
    "PeerLinkReachabilityErrors",
    () => import("./Migrations/120_PeerLinkReachabilityErrors.ts"),
  ],
  [125, "AgentFeedbackErrorCode", () => import("./Migrations/121_AgentFeedbackErrorCode.ts")],
  [126, "WorkflowOpenedRunReceipts", () => import("./Migrations/122_WorkflowOpenedRunReceipts.ts")],
  [127, "WorkflowRunTagIndex", () => import("./Migrations/123_WorkflowRunTagIndex.ts")],
  [128, "PullRequestThreadIndex", () => import("./Migrations/124_PullRequestThreadIndex.ts")],
  [
    129,
    "WorkflowRunReferenceLookup",
    () => import("./Migrations/125_WorkflowRunReferenceLookup.ts"),
  ],
  [
    130,
    "ScheduledTaskPendingOutcome",
    () => import("./Migrations/126_ScheduledTaskPendingOutcome.ts"),
  ],
  [131, "ScheduledRunPromptIndex", () => import("./Migrations/127_ScheduledRunPromptIndex.ts")],
  [
    132,
    "RunRestartContinuationIndex",
    () => import("./Migrations/128_RunRestartContinuationIndex.ts"),
  ],
  [133, "PendingSettleScripts", () => import("./Migrations/129_PendingSettleScripts.ts")],
  [134, "CleanMessageSearchIndex", () => import("./Migrations/130_CleanMessageSearchIndex.ts")],
  [135, "WorkflowRunResultPreviews", () => import("./Migrations/131_WorkflowRunResultPreviews.ts")],
  [
    136,
    "DropCommandReceiptSequenceIndex",
    () => import("./Migrations/132_DropCommandReceiptSequenceIndex.ts"),
  ],
  [
    137,
    "StripStoredToolOutputImageBytes",
    () => import("./Migrations/133_StripStoredToolOutputImageBytes.ts"),
  ],
  [
    138,
    "RefreshLinkLabelSearchText",
    () => import("./Migrations/134_RefreshLinkLabelSearchText.ts"),
  ],
  [139, "ScheduledTaskGateScript", () => import("./Migrations/135_ScheduledTaskGateScript.ts")],
  [
    140,
    "DropUnusedNodeAndTurnItemIndexes",
    () => import("./Migrations/136_DropUnusedNodeAndTurnItemIndexes.ts"),
  ],
  [141, "EffectClaimIndex", () => import("./Migrations/137_EffectClaimIndex.ts")],
  [
    142,
    "ActiveShellIndexDelegatedFrom",
    () => import("./Migrations/138_ActiveShellIndexDelegatedFrom.ts"),
  ],
  [
    143,
    "TurnItemFoldPlanningIndexes",
    () => import("./Migrations/139_TurnItemFoldPlanningIndexes.ts"),
  ],
  [144, "LimitRecoveryWakeIndex", () => import("./Migrations/140_LimitRecoveryWakeIndex.ts")],
  [145, "PendingHandoffIndex", () => import("./Migrations/141_PendingHandoffIndex.ts")],
  [146, "ThreadWorktreeLookupIndex", () => import("./Migrations/142_ThreadWorktreeLookupIndex.ts")],
  [147, "IssueThreadIndex", () => import("./Migrations/143_IssueThreadIndex.ts")],
  [148, "ScheduledTaskSendMode", () => import("./Migrations/144_ScheduledTaskSendMode.ts")],
  [
    149,
    "SubagentResultTransferIndex",
    () => import("./Migrations/145_SubagentResultTransferIndex.ts"),
  ],
  [150, "EffectOutboxPruneIndex", () => import("./Migrations/146_EffectOutboxPruneIndex.ts")],
  [151, "WorkflowStepThreadIndex", () => import("./Migrations/147_WorkflowStepThreadIndex.ts")],
  [152, "HomeWidgets", () => import("./Migrations/148_HomeWidgets.ts")],
  [
    153,
    "HomeWidgetInlineWorkOutput",
    () => import("./Migrations/149_HomeWidgetInlineWorkOutput.ts"),
  ],
  [154, "ActiveThreadGroupIndex", () => import("./Migrations/150_ActiveThreadGroupIndex.ts")],
  [155, "WebhookTaskDueIndex", () => import("./Migrations/151_WebhookTaskDueIndex.ts")],
  [156, "GuestShareLookupIndex", () => import("./Migrations/152_GuestShareLookupIndex.ts")],
  [157, "RunUpdatedEventIndex", () => import("./Migrations/153_RunUpdatedEventIndex.ts")],
  [
    158,
    "WorkflowRunsByWorkflowIndex",
    () => import("./Migrations/154_WorkflowRunsByWorkflowIndex.ts"),
  ],
  [159, "WorkflowExpiryIndexes", () => import("./Migrations/155_WorkflowExpiryIndexes.ts")],
  [160, "WorkflowRunningStepIndex", () => import("./Migrations/156_WorkflowRunningStepIndex.ts")],
  [161, "FreshContextRunIndex", () => import("./Migrations/157_FreshContextRunIndex.ts")],
  [
    162,
    "WorkflowRunsParentWaitIndex",
    () => import("./Migrations/158_WorkflowRunsParentWaitIndex.ts"),
  ],
  [163, "LiveRunForkIndex", () => import("./Migrations/159_LiveRunForkIndex.ts")],
  [
    164,
    "ProjectSettledThreadsIndex",
    () => import("./Migrations/160_ProjectSettledThreadsIndex.ts"),
  ],
  [
    165,
    "TimelineHistoryReadIndexes",
    () => import("./Migrations/161_TimelineHistoryReadIndexes.ts"),
  ],
  [
    166,
    "LegacyCommandReceiptsIndex",
    () => import("./Migrations/162_LegacyCommandReceiptsIndex.ts"),
  ],
  [167, "ThreadMessageCjkSearch", () => import("./Migrations/163_ThreadMessageCjkSearch.ts")],
  [
    168,
    "ProviderThreadNativeIdIndex",
    () => import("./Migrations/164_ProviderThreadNativeIdIndex.ts"),
  ],
  [169, "ProviderTurnUsageIndex", () => import("./Migrations/165_ProviderTurnUsageIndex.ts")],
  [
    170,
    "PendingMergeBackTransferIndex",
    () => import("./Migrations/166_PendingMergeBackTransferIndex.ts"),
  ],
  [171, "RemoteDelegatedTaskIndex", () => import("./Migrations/167_RemoteDelegatedTaskIndex.ts")],
  [172, "TurnPlanningIndexes", () => import("./Migrations/168_TurnPlanningIndexes.ts")],
  [173, "LiveWindowReadIndexes", () => import("./Migrations/169_LiveWindowReadIndexes.ts")],
  [174, "TaskFolderBaseBranch", () => import("./Migrations/170_TaskFolderBaseBranch.ts")],
  [
    175,
    "DeletedThreadWorktreeIndex",
    () => import("./Migrations/171_DeletedThreadWorktreeIndex.ts"),
  ],
  [
    176,
    "PullRequestWatchCandidateIndex",
    () => import("./Migrations/172_PullRequestWatchCandidateIndex.ts"),
  ],
  [177, "RemoteResultIndex", () => import("./Migrations/173_RemoteResultIndex.ts")],
  [178, "DeletedThreadIndex", () => import("./Migrations/174_DeletedThreadIndex.ts")],
  [179, "RunProviderInstanceIndex", () => import("./Migrations/175_RunProviderInstanceIndex.ts")],
  [180, "WorkflowStepThreadIndexes", () => import("./Migrations/176_WorkflowStepThreadIndexes.ts")],
  [
    181,
    "ProviderAutoUpdateReleases",
    () => import("./Migrations/177_ProviderAutoUpdateReleases.ts"),
  ],
  [182, "ScheduledTaskCreatedFrom", () => import("./Migrations/178_ScheduledTaskCreatedFrom.ts")],
  [183, "ContextHandoffWindowIndex", () => import("./Migrations/179_ContextHandoffWindowIndex.ts")],
  [
    184,
    "ScopedMessageSearchThreadTriggers",
    () => import("./Migrations/180_ScopedMessageSearchThreadTriggers.ts"),
  ],
  [185, "RefreshEscapeSearchText", () => import("./Migrations/181_RefreshEscapeSearchText.ts")],
  [186, "WorkflowStepMessage", () => import("./Migrations/182_WorkflowStepMessage.ts")],
  [
    187,
    "DeletedThreadCleanupClaims",
    () => import("./Migrations/183_DeletedThreadCleanupClaims.ts"),
  ],
  [
    188,
    "LatestAuthoredMessageIndex",
    () => import("./Migrations/184_LatestAuthoredMessageIndex.ts"),
  ],
  [189, "FewerEventIndexWrites", () => import("./Migrations/185_FewerEventIndexWrites.ts")],
  [190, "ResumingMessageIndex", () => import("./Migrations/186_ResumingMessageIndex.ts")],
  [
    191,
    "RunningNativeSubagentIndex",
    () => import("./Migrations/187_RunningNativeSubagentIndex.ts"),
  ],
  [
    192,
    "RefreshMultilineInlineCodeSearchText",
    () => import("./Migrations/188_RefreshMultilineInlineCodeSearchText.ts"),
  ],
  [
    193,
    "SharedSessionSubagentIndexes",
    () => import("./Migrations/189_SharedSessionSubagentIndexes.ts"),
  ],
  [194, "LaunchNotices", () => import("./Migrations/190_LaunchNotices.ts")],
  [195, "SubagentThreadIndex", () => import("./Migrations/191_SubagentThreadIndex.ts")],
  [196, "RunInstanceExecutionOrder", () => import("./Migrations/192_RunInstanceExecutionOrder.ts")],
] as const;

export const migrationManifest = migrationEntries.map(([id, name]) => [id, name] as const);

// Fork: upstream ids 33..61 register at +1 and 62+ at +4 (see the offset note in migrationEntries).
const upstreamMigrationId = (id: number) => (id >= 62 ? id + 4 : id >= 33 ? id + 1 : id);

// Startup screens warn before steps that scan or rewrite every turn item, event, or message.
// Fork: the list keeps upstream's ids, mapped onto this build's.
const LONG_MIGRATION_IDS: ReadonlySet<number> = new Set(
  [
    60, 62, 64, 66, 68, 69, 72, 73, 81, 82, 85, 86, 88, 92, 94, 95, 99, 130, 133, 134, 139, 149,
    153, 161, 163, 165, 168, 181, 184, 185, 186, 188,
  ].map(upstreamMigrationId),
);

// The newest migration that can outlast the fixed 30-minute deadline of older service launchers on
// a large database. Under one, a remote update refuses a large database with it pending. Move this
// to a newer migration that rebuilds indexes over every turn item, event, or message.
// Fork: upstream 139, compared against fork-numbered ledger ids.
export const LATEST_DEADLINE_BREAKING_MIGRATION_ID = upstreamMigrationId(139);

// Fork: upstream ids, mapped onto this build's.
const PREFETCH_MIGRATION_IDS: ReadonlySet<number> = new Set(
  [139, 149, 153, 185].map(upstreamMigrationId),
);

// Node accounts for the process's cgroup limit. Leave room for the WAL and other allocations.
export const migrationPrefetchBytes = (availableBytes: number) => Math.floor(availableBytes * 0.75);

// SQLite skips overflow pages during index builds, defeating filesystem read-ahead.
// Closing another descriptor here would drop SQLite's POSIX locks. Only a child opens the file.
const migrationPrefetch = Effect.fn("migrationPrefetch")(
  function* () {
    const platform = yield* HostProcess.Platform;
    if (platform !== "darwin" && platform !== "linux") return;
    const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
    if (Option.isNone(spawner)) return;
    const sql = yield* SqlClient.SqlClient;
    const [db] = yield* sql<{ file: string; bytes: number }>`
      SELECT file, page_count * page_size AS bytes
      FROM pragma_database_list, pragma_page_count, pragma_page_size
      WHERE name = 'main'
    `;
    const MiB = 1024 * 1024;
    if (!db?.file || db.bytes < 128 * MiB) return;
    const readCommand = (skip: number, count: number) =>
      ChildProcess.make(
        "/bin/dd",
        [`if=${db.file}`, "of=/dev/null", `bs=${MiB}`, `skip=${skip}`, `count=${count}`],
        {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          ...(platform === "linux" ? { forceKillAfter: "2 seconds" } : {}),
        },
      );

    if (platform === "darwin") {
      const totalMemory = yield* HostProcess.TotalMemoryBytes;
      yield* spawner.value.spawn(readCommand(0, Math.floor(totalMemory() / 2 / MiB)));
      return;
    }

    const available = yield* HostProcess.AvailableMemoryBytes;
    const count = Math.min(
      Math.ceil(db.bytes / (4 * MiB)),
      Math.floor(migrationPrefetchBytes(available()) / (4 * MiB)),
    );
    if (count < 1) return;
    // exitCode scopes each child to its read so a failure stops the other readers before migrations run.
    const read = Effect.fn("Migrations.readRange")(function* (skip: number) {
      const code = yield* spawner.value.exitCode(readCommand(skip, count));
      if (code !== 0) return yield* Effect.fail(code);
    });
    return Effect.forEach([0, count, 2 * count, 3 * count], read, {
      concurrency: "unbounded",
      discard: true,
    }).pipe(Effect.ignore);
  },
  Effect.catch(() => Effect.undefined),
);

const makeMigrationLoader = (throughId?: number): Migrator.Loader<never> =>
  Effect.succeed(
    migrationEntries
      .filter(([id]) => throughId === undefined || id <= throughId)
      .map(([id, name, load]) => [id, name, Effect.promise(load)] as const),
  );

// V2's schema migrations start at upstream 55 after the legacy schema
// migrations; the fork offset (see migrationEntries) registers it as 56.
const FIRST_V2_MIGRATION_ID = 56;
const manifestNames = new Map<number, string>(migrationManifest);
export const BUILD_MIGRATION_HEAD = Math.max(...migrationManifest.map(([id]) => id));
type MigrationRow = { readonly id: number; readonly name: string };

// A track switch is safe only when this build knows the recorded V2 history. Older
// databases can have site-local migrations before V2, so those remain warnings.
export function checkMigrationHistory(
  recorded: ReadonlyArray<MigrationRow>,
  throughId = BUILD_MIGRATION_HEAD,
) {
  const unknown = recorded.findLast(
    ({ id }) => id >= FIRST_V2_MIGRATION_ID && !manifestNames.has(id),
  );
  if (unknown) {
    return {
      reason: `This T3 Code build does not support database migration ${unknown.id}_${unknown.name}. Its latest migration is ${BUILD_MIGRATION_HEAD}. Start the build that wrote the database or update to a release that includes this migration.`,
    };
  }

  // Preview ids move before the migrator skips everything up to the highest recorded id.
  const previewHistory =
    throughId < FIRST_V2_MIGRATION_ID ? recorded : reconciledV2PreviewHistory(recorded);
  if (previewHistory === null) {
    return {
      reason:
        "Cannot upgrade V2 preview with unexpected later migrations. Start the build that wrote this database.",
    };
  }
  // Fork: then the name-aware ledger reconcile renumbers stock-numbered rows onto fork ids and
  // runs skipped gaps, so judge the history it leaves (or refuse what it would refuse).
  const reconciled = reconciledLedgerHistory(migrationManifest, previewHistory);
  if ("reason" in reconciled) return { reason: reconciled.reason };
  const history = reconciled.history;
  const latest = history.at(-1)?.id ?? 0;
  const names = new Map(history.map(({ id, name }) => [id, name]));
  for (const [id, name] of migrationManifest) {
    if (id < FIRST_V2_MIGRATION_ID || id > latest || id > throughId) continue;
    const actual = names.get(id);
    if (actual !== name) {
      return {
        reason: `This database's migration history would skip ${id}_${name} (recorded: ${actual ?? "nothing"}). Start the build that wrote it, or report this migration history so an upgrade path can be added.`,
      };
    }
  }
  return {
    history,
    latest,
    preview: previewHistory !== recorded,
    ledgerReconcile: history !== previewHistory,
  };
}

/**
 * Callers check the tag of Effect's error, so this extends it. The message says which build to
 * start, so the CLI prints it without a stack trace.
 */
class UnsupportedMigrationHistoryError extends Migrator.MigrationError {
  override get [CliError.userMessage]() {
    return this.message;
  }
}

export const checkMigrations = Effect.fn("checkMigrations")(function* (throughId?: number) {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  if (tables.length === 0) return { latest: 0, preview: false, ledgerReconcile: false };
  const recorded = yield* sql<MigrationRow>`
    SELECT migration_id AS id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
  const result = checkMigrationHistory(recorded, throughId);
  if (result.reason !== undefined) {
    return yield* new UnsupportedMigrationHistoryError({
      kind: "BadState",
      message: result.reason,
    });
  }
  const divergent = result.history.flatMap(({ id, name }) => {
    const expected = manifestNames.get(id);
    return expected === name ? [] : [`${id}:${name} (this build: ${expected ?? "unknown"})`];
  });
  if (divergent.length > 0) {
    yield* Effect.logWarning(
      "Database migration history diverges from this build; recorded migration ids are skipped, not reconciled by name.",
    ).pipe(Effect.annotateLogs({ divergent }));
  }
  return {
    latest: result.latest,
    preview: result.preview,
    ledgerReconcile: result.ledgerReconcile,
  };
});

export const isDatabaseBusy = (cause: unknown) =>
  SqlError.isSqlError(cause) && cause.reason._tag === "LockTimeoutError";

// Closing a writer can checkpoint a WAL left by a crashed server, even without a single write.
export const checkDatabaseFile = Effect.fn("checkDatabaseFile")(function* (
  filename: string,
  options?: {
    readonly writerWorker?: boolean;
    readonly sqliteClientLayer?: typeof NodeSqliteClient.layer;
  },
) {
  const clientLayer = options?.sqliteClientLayer ?? NodeSqliteClient.layer;
  yield* checkMigrations().pipe(
    Effect.provide(
      clientLayer({
        ...(options?.writerWorker === undefined ? {} : { writerWorker: options.writerWorker }),
        filename,
        readonly: true,
      }),
    ),
  );
});

const readLatestRecordedId = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [latest] = yield* sql<{
    readonly id: number | null;
  }>`SELECT MAX(migration_id) AS id FROM effect_sql_migrations`;
  return latest?.id ?? 0;
});

const run = Migrator.make({});

export interface RunMigrationsOptions {
  readonly toMigrationInclusive?: number | undefined;
}

export const runMigrations = Effect.fn("runMigrations")(function* ({
  toMigrationInclusive,
}: RunMigrationsOptions = {}) {
  const progress = yield* Effect.serviceOption(DatabaseMigrationProgress.DatabaseMigrationProgress);
  const {
    latest: checkedLatestId,
    preview,
    ledgerReconcile,
  } = yield* checkMigrations(toMigrationInclusive);
  // The desktop waits past its readiness budget until the finished line follows this one.
  if (
    preview ||
    ledgerReconcile ||
    checkedLatestId < (toMigrationInclusive ?? BUILD_MIGRATION_HEAD)
  ) {
    yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
  }
  const previewMigrations = preview ? yield* reconcileV2PreviewMigration() : [];
  // Order matters: V2 history check (simulates both reconciles) -> preview reconcile ->
  // name-aware reconcile onto fork ids (runs skipped gaps) -> ordinal Migrator. The name-aware
  // reconcile is read-only when the ledger already matches, so it runs always.
  const ledgerGapMigrations = yield* reconcileMigrationLedger(migrationEntries);
  const latestRecordedId =
    preview || ledgerReconcile || ledgerGapMigrations.length > 0
      ? yield* readLatestRecordedId
      : checkedLatestId;
  const pending = migrationEntries.filter(
    ([id]) =>
      id > latestRecordedId && (toMigrationInclusive === undefined || id <= toMigrationInclusive),
  );
  // One transaction per migration: an index build on a large database can take minutes, and a
  // restart then resumes after the last finished migration instead of rolling all of them back.
  const executedMigrations: Array<readonly [id: number, name: string]> = [
    ...previewMigrations,
    ...ledgerGapMigrations,
  ];
  yield* Effect.gen(function* () {
    const prefetch =
      latestRecordedId > 0 && pending.some(([id]) => PREFETCH_MIGRATION_IDS.has(id))
        ? yield* migrationPrefetch()
        : undefined;
    for (const [index, [id, name]] of pending.entries()) {
      const step = {
        current: index + 1,
        total: pending.length,
        ...(LONG_MIGRATION_IDS.has(id) || (index === 0 && prefetch) ? { long: true } : {}),
      };
      if (Option.isSome(progress)) {
        yield* Ref.set(progress.value.current, step);
      }
      if (latestRecordedId > 0) {
        yield* Effect.log(formatDatabaseMigrationProgress(step)).pipe(
          Effect.annotateLogs({
            migration: `${id}_${name}`,
            progress: `${index + 1} of ${pending.length}`,
          }),
        );
      }
      if (index === 0 && prefetch) yield* prefetch;
      executedMigrations.push(...(yield* run({ loader: makeMigrationLoader(id) })));
    }
  }).pipe(
    Effect.scoped,
    Effect.ensuring(Option.isSome(progress) ? Ref.set(progress.value.current, null) : Effect.void),
  );
  const migrations = executedMigrations.map(([id, name]) => `${id}_${name}`);
  yield* migrations.length === 0
    ? Effect.logDebug("Database schema is current")
    : Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE).pipe(Effect.annotateLogs({ migrations }));

  return executedMigrations;
});
