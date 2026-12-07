import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../lib/api";
import SafetyPage from "./SafetyPage";

vi.mock("../lib/api", () => ({
  api: { safetyLimits: vi.fn(), recommend: vi.fn(), setSafetyLimits: vi.fn() },
}));

const limits = { max_vibration: 4, max_temperature: 80 };

describe("SafetyPage limit editing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.safetyLimits).mockResolvedValue({ limits, defaults: limits } as never);
    vi.mocked(api.recommend).mockResolvedValue({ result: { recommendations: [], verdict: "none", message: "" } } as never);
    vi.mocked(api.setSafetyLimits).mockResolvedValue({ limits } as never);
  });

  it("never sends a limit change without an explicit confirmation", async () => {
    render(<SafetyPage />);
    const input = await screen.findByDisplayValue("4");
    fireEvent.change(input, { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: /Review changes \(1\)/ }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("4 → 6");
    expect(api.setSafetyLimits).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.setSafetyLimits).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Review changes/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.setSafetyLimits).toHaveBeenCalledTimes(1));
    expect(api.setSafetyLimits).toHaveBeenCalledWith({ max_vibration: 6 });
  });

  it("states that a simulator verdict is not authorization for real equipment", async () => {
    render(<SafetyPage />);
    expect(await screen.findByText(/not authorization to change real equipment/)).toBeInTheDocument();
  });

  it("disables review when nothing was changed", async () => {
    render(<SafetyPage />);
    await screen.findByDisplayValue("4");
    expect(screen.getByRole("button", { name: /Review changes \(0\)/ })).toBeDisabled();
  });
});
