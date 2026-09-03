import { describe, expect, it, vi } from "vitest";

import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import { GatewayResponseError } from "@/lib/gateway/errors";
import {
  createGatewayTask,
  normalizeGatewayTaskStatus,
  normalizeGatewayTimestamp,
  deleteGatewayTask,
  isUnsupportedTaskGatewayError,
  listGatewayTasks,
  updateGatewayTask,
} from "@/lib/tasks/gateway";

describe("task gateway client", () => {
  it("lists tasks via tasks.list", async () => {
    const client = {
      call: vi.fn(async () => ({ tasks: [] })),
    } as unknown as GatewayClient;

    await listGatewayTasks(client);

    // The gateway rejects any property its schema does not declare, so this call must stay empty.
    expect(client.call).toHaveBeenCalledWith("tasks.list", {});
  });

  it("maps the gateway's run statuses onto board columns", () => {
    expect(normalizeGatewayTaskStatus("queued")).toBe("todo");
    expect(normalizeGatewayTaskStatus("running")).toBe("in_progress");
    expect(normalizeGatewayTaskStatus("completed")).toBe("done");
    expect(normalizeGatewayTaskStatus("cancelled")).toBe("done");
    expect(normalizeGatewayTaskStatus("failed")).toBe("blocked");
    expect(normalizeGatewayTaskStatus("timed_out")).toBe("blocked");
  });

  it("passes board statuses through and parks anything unknown in todo", () => {
    for (const status of ["todo", "in_progress", "blocked", "review", "done"]) {
      expect(normalizeGatewayTaskStatus(status)).toBe(status);
    }
    // A status a future gateway invents must not reach the board as-is.
    expect(normalizeGatewayTaskStatus("paused")).toBe("todo");
    expect(normalizeGatewayTaskStatus(undefined)).toBe("todo");
    expect(normalizeGatewayTaskStatus(42)).toBe("todo");
  });

  it("turns the gateway's epoch stamps into ISO strings", () => {
    const ms = Date.UTC(2026, 8, 3, 1, 2, 3);
    expect(normalizeGatewayTimestamp(ms)).toBe("2026-09-03T01:02:03.000Z");
    expect(normalizeGatewayTimestamp(Math.floor(ms / 1000))).toBe("2026-09-03T01:02:03.000Z");
    expect(normalizeGatewayTimestamp("2026-09-03T01:02:03.000Z")).toBe("2026-09-03T01:02:03.000Z");
  });

  it("falls back rather than emitting something no consumer can trim", () => {
    const fallback = "2026-01-01T00:00:00.000Z";
    for (const bad of [undefined, null, "", "not-a-date", Number.NaN, {}]) {
      expect(normalizeGatewayTimestamp(bad, fallback)).toBe(fallback);
    }
    expect(typeof normalizeGatewayTimestamp(undefined)).toBe("string");
  });

  it("creates tasks via tasks.create", async () => {
    const client = {
      call: vi.fn(async () => ({ id: "task-1", title: "Ship board", status: "todo" })),
    } as unknown as GatewayClient;

    await createGatewayTask(client, {
      title: "Ship board",
      description: "Release the board.",
      status: "todo",
      source: "claw3d_manual",
    });

    expect(client.call).toHaveBeenCalledWith(
      "tasks.create",
      expect.objectContaining({
        title: "Ship board",
        description: "Release the board.",
        status: "todo",
        source: "claw3d_manual",
      })
    );
  });

  it("updates and deletes tasks via gateway methods", async () => {
    const client = {
      call: vi.fn(async () => ({ ok: true })),
    } as unknown as GatewayClient;

    await updateGatewayTask(client, "task-1", { status: "review" });
    await deleteGatewayTask(client, "task-1");

    expect(client.call).toHaveBeenCalledWith(
      "tasks.update",
      expect.objectContaining({ id: "task-1", status: "review" })
    );
    expect(client.call).toHaveBeenCalledWith("tasks.delete", { id: "task-1" });
  });

  it("detects unsupported task gateway methods", () => {
    expect(
      isUnsupportedTaskGatewayError(
        new GatewayResponseError({
          code: "METHOD_NOT_FOUND",
          message: "Unknown method tasks.list",
        })
      )
    ).toBe(true);
  });
});
