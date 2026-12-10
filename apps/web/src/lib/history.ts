/** Optional, local-only transfer history (metadata only; never file contents). */
export interface HistoryEntry {
  direction: "sent" | "received";
  name: string;
  bytes: number;
  seconds: number;
  when: number;
  verified?: boolean;
}

const KEY = "photon.history.v1";

export function readHistory(): HistoryEntry[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as HistoryEntry[];
  } catch {
    return [];
  }
}

export function addHistory(e: HistoryEntry): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([e, ...readHistory()].slice(0, 50)));
  } catch {
    /* ignore */
  }
}

export function clearHistory(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
