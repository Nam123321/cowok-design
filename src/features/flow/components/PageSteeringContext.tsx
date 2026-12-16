// @story 17.5
// @implements Page-level steering & semantic surface background context shared between Stage & Edit Studio Tab 1
import React, { createContext, useContext } from "react";
import type { SteeringChipId } from "../../sketch-polish/SteeringChipsBar";

export interface PageSteeringContextValue {
  activeChipId: SteeringChipId | null;
  isApplying: boolean;
  canUndo: boolean;
  onSelectChip: (chipId: SteeringChipId) => void;
  onUndo: () => void;
  pageSurfaceToken: string;
  onSelectPageSurfaceToken: (token: string) => void;
  brandSwatches?: {
    primary?: string;
    surface?: string;
    canvas?: string;
    text?: string;
  };
}

const PageSteeringContext = createContext<PageSteeringContextValue | null>(null);

export const PageSteeringProvider: React.FC<{
  value: PageSteeringContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <PageSteeringContext.Provider value={value}>{children}</PageSteeringContext.Provider>
);

export function usePageSteeringContext(): PageSteeringContextValue | null {
  return useContext(PageSteeringContext);
}
