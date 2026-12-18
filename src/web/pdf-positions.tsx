import { createContext, useState, type ReactNode } from "react";

interface PdfPosition {
  index: number;
  ratio: number;
  fraction: number;
  left: number;
  zoom: number;
}

export const PdfPositions = createContext<Map<string, PdfPosition> | null>(null);

// Keep only reading positions while the pane is open. PDF bytes and canvases
// can still be released as soon as the user switches tabs.
export function PdfPositionProvider({ children }: { children: ReactNode }) {
  const [positions] = useState(() => new Map<string, PdfPosition>());
  return <PdfPositions.Provider value={positions}>{children}</PdfPositions.Provider>;
}
