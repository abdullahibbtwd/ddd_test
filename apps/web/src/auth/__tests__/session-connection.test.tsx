import type { AuthUser } from "@ddcrm/shared";
import { QueryClient } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "@/api/mutator";
import {
  getMeFailureCount,
  loadShellUser,
  meQueryOptions,
  recordMeFailure,
  resetMeFailures,
} from "@/auth/session";
import { ConnectionBannerGate, ShellPending } from "@/routes/-shell-connection";

const meMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/generated/auth/auth", () => ({
  getAuthControllerMeQueryKey: () => ["/api/auth/me"],
  authControllerMe: meMock,
}));

const USER: AuthUser = {
  id: "u1",
  email: "admin@example.test",
  name: "Админ",
  role: "ADMIN",
  areas: [],
  mustChangePassword: false,
};
const meOk = { data: { user: USER } };

function http(status: number) {
  return new ApiRequestError(status, { code: status === 401 ? "UNAUTHENTICATED" : "INTERNAL", message: "x" } as never);
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

const noSleep = () => Promise.resolve();

beforeEach(() => {
  meMock.mockReset();
  resetMeFailures();
});
afterEach(() => resetMeFailures());

describe("loadShellUser (T23-E2E-AUTH-ME-502)", () => {
  it("returns the user on success", async () => {
    meMock.mockResolvedValue(meOk);
    const result = await loadShellUser(newClient(), { sleep: noSleep });
    expect(result).toMatchObject({ status: "ok", stale: false });
    expect(getMeFailureCount()).toBe(0);
  });

  it("401 → unauthenticated (redirect to /login) and drops cached user", async () => {
    meMock.mockRejectedValue(http(401));
    const client = newClient();
    client.setQueryData(meQueryOptions.queryKey, USER);
    client.getQueryCache().find({ queryKey: meQueryOptions.queryKey })!.setState({
      dataUpdatedAt: 0,
    } as never);
    const result = await loadShellUser(client, { sleep: noSleep });
    expect(result.status).toBe("unauthenticated");
    expect(client.getQueryData(meQueryOptions.queryKey)).toBeUndefined();
    expect(getMeFailureCount()).toBe(0);
  });

  it("502 with a cached user keeps the user on the page and counts a failure", async () => {
    meMock.mockRejectedValue(http(502));
    const client = newClient();
    client.setQueryData(meQueryOptions.queryKey, USER);
    client.getQueryCache().find({ queryKey: meQueryOptions.queryKey })!.setState({
      dataUpdatedAt: 0,
    } as never);
    const result = await loadShellUser(client, { sleep: noSleep });
    expect(result).toMatchObject({ status: "ok", stale: true });
    expect(getMeFailureCount()).toBe(1);
  });

  it("network error (status 0) is treated like 5xx, not like 401", async () => {
    meMock.mockRejectedValue(http(0));
    const client = newClient();
    client.setQueryData(meQueryOptions.queryKey, USER);
    client.getQueryCache().find({ queryKey: meQueryOptions.queryKey })!.setState({
      dataUpdatedAt: 0,
    } as never);
    const result = await loadShellUser(client, { sleep: noSleep });
    expect(result.status).toBe("ok");
  });

  it("cold load: retries, recovers when /me comes back", async () => {
    meMock.mockRejectedValueOnce(http(502)).mockResolvedValue(meOk);
    const sleep = vi.fn(noSleep);
    const result = await loadShellUser(newClient(), { sleep });
    expect(result).toMatchObject({ status: "ok", stale: false });
    expect(sleep).toHaveBeenCalledWith(5_000);
    expect(getMeFailureCount()).toBe(0);
  });

  it("cold load: after 3 consecutive failures lets the user leave instead of locking", async () => {
    meMock.mockRejectedValue(http(503));
    const sleep = vi.fn(noSleep);
    const result = await loadShellUser(newClient(), { sleep });
    expect(result.status).toBe("unavailable");
    expect(meMock).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });
});

describe("connection banner", () => {
  it("is hidden while healthy and shows the Bulgarian muted message after a failure", () => {
    render(<ConnectionBannerGate />);
    expect(screen.queryByTestId("connection-banner")).not.toBeInTheDocument();

    act(() => {
      recordMeFailure();
    });
    expect(screen.getByTestId("connection-banner")).toHaveTextContent(
      "Проблем с връзката. Опитваме отново...",
    );
    expect(screen.getByRole("status")).toBeInTheDocument();

    act(() => resetMeFailures());
    expect(screen.queryByTestId("connection-banner")).not.toBeInTheDocument();
  });

  it("cold-load pending screen shows the banner only once /me has failed", () => {
    const { container } = render(<ShellPending />);
    expect(container).toBeEmptyDOMElement();
    act(() => {
      recordMeFailure();
    });
    expect(screen.getByTestId("connection-banner")).toBeInTheDocument();
  });
});
