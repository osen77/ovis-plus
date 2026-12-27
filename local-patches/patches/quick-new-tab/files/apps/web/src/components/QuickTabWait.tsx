import { Suspense, type ReactNode } from "react";

/** A quick launch draws nothing while the dialog's chunk loads; a load that failed still reaches LazySurface. */
export function QuickTabWait({ quick, children }: { quick: boolean; children: ReactNode }) {
  return quick ? <Suspense fallback={null}>{children}</Suspense> : children;
}
