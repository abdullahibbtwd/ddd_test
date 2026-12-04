import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ImportSettingsPage } from "../settings.import";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}:${JSON.stringify(opts)}` : key,
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: unknown) => opts,
}));

vi.mock("@/api/rambo-import", () => ({
  dryRunRamboImport: vi.fn(),
  commitRamboImport: vi.fn(),
  rollbackRamboImport: vi.fn(),
  downloadRamboReviewCsv: vi.fn(),
  getLatestRamboImport: vi.fn().mockRejectedValue(new Error("none")),
  listImportReview: vi.fn().mockResolvedValue({ data: { items: [], total: 0 } }),
  resolveImportReview: vi.fn(),
}));

vi.mock("../-import-review-drawer", () => ({
  ImportReviewDrawer: () => null,
}));

vi.mock("@/api/mutator", () => ({
  isApiRequestError: () => false,
}));

vi.mock("@/lib/error-message", () => ({
  translateApiError: (_t: unknown, code: string) => code,
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({
    children,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { children: React.ReactNode }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));

vi.mock("@/components/ui/label", () => ({
  Label: ({
    children,
    ...props
  }: React.LabelHTMLAttributes<HTMLLabelElement> & { children: React.ReactNode }) => (
    <label {...props}>{children}</label>
  ),
}));

describe("import settings page", () => {
  it("keeps Confirm Import disabled until a successful dry-run", () => {
    render(<ImportSettingsPage />);
    expect(screen.getByTestId("import-file-input")).toBeTruthy();
    expect(screen.getByTestId("import-confirm")).toBeDisabled();
    expect(screen.getByTestId("import-download-review")).toBeDisabled();
    expect(screen.getByTestId("import-status")).toBeTruthy();
    // No committed batch and no unresolved rows → manual entry hidden.
    expect(screen.queryByTestId("import-manual-entry")).toBeNull();
  });
});
