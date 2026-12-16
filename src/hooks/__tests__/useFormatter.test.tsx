// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { useFormatter } from "../useFormatter";

describe("useFormatter referential stability & cached formatting", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps returned formatter object and function identities identical across re-renders", () => {
    const snapshots: Array<ReturnType<typeof useFormatter>> = [];

    const Probe: React.FC<{ tick: number; locale: string; currency: string }> = ({
      tick,
      locale,
      currency,
    }) => {
      const fmt = useFormatter({ locale, currency });
      snapshots.push(fmt);
      return (
        <div data-testid="probe">
          {tick}:{fmt.formatNumber(1234)}:{fmt.formatCurrency(50)}:{fmt.formatTime(1730500000000)}
        </div>
      );
    };

    const { rerender } = render(<Probe tick={1} locale="vi-VN" currency="USD" />);
    rerender(<Probe tick={2} locale="vi-VN" currency="USD" />);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]).toBe(snapshots[0]);
    expect(snapshots[1]!.formatTime).toBe(snapshots[0]!.formatTime);
    expect(snapshots[1]!.formatCurrency).toBe(snapshots[0]!.formatCurrency);
    expect(snapshots[1]!.formatNumber).toBe(snapshots[0]!.formatNumber);
    expect(snapshots[1]!.formatDate).toBe(snapshots[0]!.formatDate);
    expect(snapshots[1]!.formatUnit).toBe(snapshots[0]!.formatUnit);

    rerender(<Probe tick={3} locale="en-US" currency="USD" />);
    expect(snapshots).toHaveLength(3);
    expect(snapshots[2]).not.toBe(snapshots[1]);
    expect(snapshots[2]!.formatTime).not.toBe(snapshots[1]!.formatTime);
    expect(screen.getByTestId("probe").textContent).toContain("1,234");
  });
});
