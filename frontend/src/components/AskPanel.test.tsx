import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { AskPanel } from "./AskPanel";

vi.mock("../lib/api", () => ({ api: { ask: vi.fn() } }));

describe("AskPanel", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends one request per question, shows the answer and can clear it", async () => {
    vi.mocked(api.ask).mockResolvedValue({ text: "The Guardian says HUMAN_REVIEW.", source: "engine", kind: "guardian", facts: {} } as never);
    render(<AskPanel />);
    fireEvent.change(screen.getByLabelText(/Evidence-grounded operator question/), { target: { value: "Is it approved?" } });
    const form = screen.getByRole("button", { name: "Ask CausalTwin" }).closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form); // duplicate submission while the first is still running
    expect(await screen.findByText(/HUMAN_REVIEW/)).toBeInTheDocument();
    expect(api.ask).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Clear answer" }));
    await waitFor(() => expect(screen.queryByText(/HUMAN_REVIEW/)).not.toBeInTheDocument());
  });

  it("offers the Guardian question as a suggestion", () => {
    render(<AskPanel />);
    expect(screen.getByRole("button", { name: /approved by the Safety Guardian/ })).toBeInTheDocument();
  });
});
