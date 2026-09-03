import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import { GatewayResponseError } from "@/lib/gateway/errors";
import { isTaskBoardStatus } from "@/features/office/tasks/types";
import type { TaskBoardCard, TaskBoardStatus } from "@/features/office/tasks/types";

// A gateway "task" is a RUN, and it has its own vocabulary — nothing to do with kanban columns.
// Assuming the two matched is what put a `failed` card into a board keyed by five statuses,
// where the column lookup came back undefined and took the whole page down with
// "Cannot read properties of undefined (reading 'push')".
export const GATEWAY_TASK_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
  "timed_out",
] as const;

export type GatewayTaskStatus = (typeof GATEWAY_TASK_STATUSES)[number];

const GATEWAY_STATUS_TO_BOARD: Record<GatewayTaskStatus, TaskBoardStatus> = {
  queued: "todo",
  running: "in_progress",
  completed: "done",
  // A cancelled run is finished and needs nobody; a failed or timed-out one wants attention.
  cancelled: "done",
  failed: "blocked",
  timed_out: "blocked",
};

/**
 * Map whatever the gateway reports onto a board column. Values the board already understands
 * pass through; anything unrecognised — including statuses a future gateway version invents —
 * lands in `todo` rather than crashing the board.
 */
export const normalizeGatewayTaskStatus = (raw: unknown): TaskBoardStatus => {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (isTaskBoardStatus(value)) return value;
  return GATEWAY_STATUS_TO_BOARD[value as GatewayTaskStatus] ?? "todo";
};

/**
 * The gateway stamps tasks with epoch milliseconds (`TaskSummary.createdAt` is an integer);
 * the board and the shared store both speak ISO strings and call `.trim()` on them. Passing the
 * number straight through is what made every task-store write 500 with
 * "createdAt?.trim is not a function".
 */
export const normalizeGatewayTimestamp = (
  raw: unknown,
  fallback: string = new Date().toISOString()
): string => {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    // Tolerate seconds as well as milliseconds: anything below ~1e11 cannot be a recent ms stamp.
    const ms = raw < 1e11 ? raw * 1000 : raw;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    const date = new Date(trimmed);
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
  }
  return fallback;
};

export type GatewayTaskRecord = {
  id: string;
  title: string;
  description?: string | null;
  // Deliberately wider than TaskBoardStatus: this is the gateway's word, not the board's.
  status: TaskBoardStatus | GatewayTaskStatus | string;
  source?: TaskBoardCard["source"];
  sourceEventId?: string | null;
  assignedAgentId?: string | null;
  // Epoch milliseconds from the gateway; ISO from other adapters. Normalize before use.
  createdAt: string | number;
  updatedAt: string | number;
  playbookJobId?: string | null;
  runId?: string | null;
  channel?: string | null;
  externalThreadId?: string | null;
  lastActivityAt?: string | number | null;
  notes?: string[];
  archived?: boolean;
};

export type GatewayTasksListResult = {
  tasks: GatewayTaskRecord[];
};

export type GatewayTaskCreateInput = {
  title: string;
  description?: string;
  status?: TaskBoardStatus;
  assignedAgentId?: string | null;
  playbookJobId?: string | null;
  runId?: string | null;
  channel?: string | null;
  externalThreadId?: string | null;
  notes?: string[];
  source?: TaskBoardCard["source"];
  sourceEventId?: string | null;
};

export type GatewayTaskUpdateInput = {
  title?: string;
  description?: string;
  status?: TaskBoardStatus;
  assignedAgentId?: string | null;
  playbookJobId?: string | null;
  runId?: string | null;
  channel?: string | null;
  externalThreadId?: string | null;
  notes?: string[];
  archived?: boolean;
};

const trimOrUndefined = (value: string | null | undefined) => {
  const trimmed = value?.trim() ?? "";
  return trimmed || undefined;
};

export const isUnsupportedTaskGatewayError = (error: unknown): boolean => {
  if (!(error instanceof GatewayResponseError)) return false;
  const code = error.code.trim().toUpperCase();
  const message = error.message.trim().toLowerCase();
  if (code === "METHOD_NOT_FOUND" || code === "NOT_IMPLEMENTED") return true;
  if (code !== "INVALID_REQUEST" && code !== "NOT_FOUND") {
    return message.includes("unknown method") || message.includes("not implemented");
  }
  return (
    message.includes("unknown method") ||
    message.includes("not implemented") ||
    message.includes("tasks.") ||
    message.includes("task ")
  );
};

// tasks.list validates its params strictly (additionalProperties: false) and knows nothing
// about archiving — it pages over task runs and accepts only cursor/limit/status/agentId/
// sessionKey. Sending `includeArchived` made every call fail with INVALID_REQUEST, which the
// board surfaced as "Failed to load tasks from OpenClaw". Archived cards are a Studio-side
// concept and are filtered where they are rendered, so nothing is lost by not asking for them.
export const listGatewayTasks = async (
  client: GatewayClient
): Promise<GatewayTasksListResult> => {
  return client.call<GatewayTasksListResult>("tasks.list", {});
};

export const createGatewayTask = async (
  client: GatewayClient,
  input: GatewayTaskCreateInput
): Promise<GatewayTaskRecord> => {
  const title = trimOrUndefined(input.title);
  if (!title) throw new Error("Task title is required.");
  return client.call<GatewayTaskRecord>("tasks.create", {
    title,
    ...(trimOrUndefined(input.description) ? { description: trimOrUndefined(input.description) } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.assignedAgentId !== undefined ? { assignedAgentId: input.assignedAgentId } : {}),
    ...(input.playbookJobId !== undefined ? { playbookJobId: input.playbookJobId } : {}),
    ...(input.runId !== undefined ? { runId: input.runId } : {}),
    ...(input.channel !== undefined ? { channel: trimOrUndefined(input.channel) ?? null } : {}),
    ...(input.externalThreadId !== undefined
      ? { externalThreadId: trimOrUndefined(input.externalThreadId) ?? null }
      : {}),
    ...(input.notes ? { notes: input.notes } : {}),
    ...(input.source ? { source: input.source } : {}),
    ...(input.sourceEventId !== undefined ? { sourceEventId: input.sourceEventId } : {}),
  });
};

export const updateGatewayTask = async (
  client: GatewayClient,
  id: string,
  patch: GatewayTaskUpdateInput
): Promise<GatewayTaskRecord> => {
  const taskId = trimOrUndefined(id);
  if (!taskId) throw new Error("Task id is required.");
  return client.call<GatewayTaskRecord>("tasks.update", {
    id: taskId,
    ...(patch.title !== undefined ? { title: trimOrUndefined(patch.title) ?? "" } : {}),
    ...(patch.description !== undefined
      ? { description: trimOrUndefined(patch.description) ?? "" }
      : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.assignedAgentId !== undefined ? { assignedAgentId: patch.assignedAgentId } : {}),
    ...(patch.playbookJobId !== undefined ? { playbookJobId: patch.playbookJobId } : {}),
    ...(patch.runId !== undefined ? { runId: patch.runId } : {}),
    ...(patch.channel !== undefined ? { channel: trimOrUndefined(patch.channel) ?? null } : {}),
    ...(patch.externalThreadId !== undefined
      ? { externalThreadId: trimOrUndefined(patch.externalThreadId) ?? null }
      : {}),
    ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
    ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
  });
};

export const deleteGatewayTask = async (client: GatewayClient, id: string) => {
  const taskId = trimOrUndefined(id);
  if (!taskId) throw new Error("Task id is required.");
  return client.call<{ ok: boolean; removed?: boolean }>("tasks.delete", { id: taskId });
};
