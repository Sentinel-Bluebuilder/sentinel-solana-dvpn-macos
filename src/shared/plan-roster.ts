// ─── The servers shown for a plan (Plans page) ───
export interface PlanServer { node: string; live: boolean; probedAt: number; listed?: boolean }

/** The provider did not give its list: the servers this computer still has access to need nothing from it (live 51249178515). */
export function serversWithoutProvider(held: string[]): PlanServer[] {
  return [...new Set(held)].map((node) => ({ node, live: false, probedAt: 0 }));
}
