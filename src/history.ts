export const HISTORY_PAGE_SIZE = 20;
export const HISTORY_MESSAGE_PAGE = 80;

export function historyPage(raw: string): number {
  const page = Number.parseInt(raw || "1", 10);
  if (!Number.isFinite(page) || page < 1) return 1;
  return Math.min(page, 500);
}

export function historyQuery(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 40);
}

export function historyBeforeId(raw: string): number {
  const id = Number.parseInt(raw || "0", 10);
  if (!Number.isFinite(id) || id < 1) return 0;
  return id;
}
