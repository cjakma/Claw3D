import { describe, expect, it } from "vitest";

import {
  CONNECT_TIMEOUT_ERROR_CODE,
  accrueConnectElapsedMs,
  resolveGatewayAutoRetryDelayMs,
} from "@/lib/gateway/GatewayClient";

const baseParams = {
  status: "disconnected" as const,
  didAutoConnect: true,
  hasConnectedOnce: true,
  wasManualDisconnect: false,
  gatewayUrl: "wss://remote.example",
  errorMessage: null as string | null,
  connectErrorCode: null as string | null,
  lastDisconnectCode: null as number | null,
  attempt: 0,
};

describe("accrueConnectElapsedMs", () => {
  it("charges a normal tick at face value", () => {
    expect(accrueConnectElapsedMs(500)).toBe(500);
    expect(accrueConnectElapsedMs(120)).toBe(120);
  });

  it("refuses to bill a main-thread stall in full", () => {
    // A 6.5s stall (measured on a software-rendered first paint) must not eat half the budget.
    expect(accrueConnectElapsedMs(6_500)).toBe(1_000);
    expect(accrueConnectElapsedMs(60_000)).toBe(1_000);
  });

  it("never goes backwards when the clock does", () => {
    expect(accrueConnectElapsedMs(-2_000)).toBe(0);
  });

  it("still spends the budget on a page that is running", () => {
    let spent = 0;
    for (let i = 0; i < 26; i += 1) spent += accrueConnectElapsedMs(500);
    expect(spent).toBe(13_000);
  });
});

describe("resolveGatewayAutoRetryDelayMs", () => {
  it("retries a first connect that only timed out", () => {
    // hasConnectedOnce is false on a cold load; before this, a timeout there was terminal and
    // the office sat on "Not connected to a gateway" until someone clicked Connect.
    const delay = resolveGatewayAutoRetryDelayMs({
      ...baseParams,
      hasConnectedOnce: false,
      connectErrorCode: CONNECT_TIMEOUT_ERROR_CODE,
      errorMessage: "Timed out connecting to the gateway.",
    });

    expect(delay).toBeGreaterThan(0);
  });

  it("still gives up on a first connect that failed for any other reason", () => {
    expect(
      resolveGatewayAutoRetryDelayMs({
        ...baseParams,
        hasConnectedOnce: false,
        connectErrorCode: null,
        errorMessage: "Gateway closed (1006): ",
      })
    ).toBeNull();
    expect(
      resolveGatewayAutoRetryDelayMs({
        ...baseParams,
        hasConnectedOnce: false,
        connectErrorCode: "studio.gateway_url_missing",
      })
    ).toBeNull();
  });

  it("bounds timeout retries like every other retry", () => {
    expect(
      resolveGatewayAutoRetryDelayMs({
        ...baseParams,
        hasConnectedOnce: false,
        connectErrorCode: CONNECT_TIMEOUT_ERROR_CODE,
        attempt: 20,
      })
    ).toBeNull();
  });

  it("does not retry when upstream gateway url is missing on Studio host", () => {
    const delay = resolveGatewayAutoRetryDelayMs({
      ...baseParams,
      errorMessage: "Gateway error (studio.gateway_url_missing): Upstream gateway URL is missing.",
      connectErrorCode: "studio.gateway_url_missing",
    });

    expect(delay).toBeNull();
  });

  it("does not retry when the upstream websocket upgrade fails", () => {
    const delay = resolveGatewayAutoRetryDelayMs({
      ...baseParams,
      errorMessage:
        "Gateway error (studio.upstream_error): Failed to connect to upstream gateway WebSocket.",
      connectErrorCode: "studio.upstream_error",
    });

    expect(delay).toBeNull();
  });

  it("does not retry when the upstream websocket handshake times out", () => {
    const delay = resolveGatewayAutoRetryDelayMs({
      ...baseParams,
      errorMessage:
        "Gateway error (studio.upstream_timeout): Timed out connecting Studio to the upstream gateway WebSocket.",
      connectErrorCode: "studio.upstream_timeout",
    });

    expect(delay).toBeNull();
  });

  it("does not retry when the upstream gateway explicitly rejects pairing", () => {
    const delay = resolveGatewayAutoRetryDelayMs({
      ...baseParams,
      errorMessage:
        "Gateway error (studio.upstream_rejected): Upstream gateway rejected connect (1008): pairing required.",
      connectErrorCode: "studio.upstream_rejected",
    });

    expect(delay).toBeNull();
  });

  it("uses a longer base delay when disconnected by rate limiting (code 1008)", () => {
    const delay = resolveGatewayAutoRetryDelayMs({
      ...baseParams,
      lastDisconnectCode: 1008,
      attempt: 0,
    });

    expect(delay).toBe(15_000);
  });

  it("applies exponential backoff on top of rate-limit base delay", () => {
    const delay = resolveGatewayAutoRetryDelayMs({
      ...baseParams,
      lastDisconnectCode: 1008,
      attempt: 1,
    });

    expect(delay).toBe(22_500);
  });

  it("uses standard base delay for normal disconnects", () => {
    const delay = resolveGatewayAutoRetryDelayMs({
      ...baseParams,
      lastDisconnectCode: 1012,
      attempt: 0,
    });

    expect(delay).toBe(2_000);
  });
});

