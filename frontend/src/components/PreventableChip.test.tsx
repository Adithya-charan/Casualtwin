import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { useSimStore } from "../state/stores";
import { PreventableChip } from "./PreventableChip";

vi.mock("../lib/api", () => ({ api: { preventability: vi.fn() } }));

const mockStatus = (status: string, extra: Record<string, unknown> = {}): void => {
  vi.mocked(api.preventability).mockResolvedValue({ status, message: `backend says ${status}`, ...extra } as never);
};

describe("PreventableChip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSimStore.setState({ status: { running: true } as never });
  });

  it("does not use one blanket 'Window closed' label for different backend statuses", async () => {
    mockStatus("already_late");
    const first = render(<PreventableChip />);
    expect(await screen.findByText(/Failure level reached/)).toBeInTheDocument();
    first.unmount();

    mockStatus("too_late");
    render(<PreventableChip />);
    expect(await screen.findByText(/No single safe fix left/)).toBeInTheDocument();
    expect(screen.queryByText(/Window closed/)).not.toBeInTheDocument();
  });

  it("shows the remaining time only for a preventable status", async () => {
    mockStatus("preventable_until", { preventable_for_seconds: 300 });
    render(<PreventableChip />);
    expect(await screen.findByText(/Preventable for/)).toBeInTheDocument();
    expect(screen.getByText("05:00")).toBeInTheDocument();
  });

  it("renders nothing when no failure is projected", async () => {
    mockStatus("no_failure_projected");
    const { container } = render(<PreventableChip />);
    await vi.waitFor(() => expect(api.preventability).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("does not poll while the simulator is not running", () => {
    useSimStore.setState({ status: { running: false } as never });
    render(<PreventableChip />);
    expect(api.preventability).not.toHaveBeenCalled();
  });
});
