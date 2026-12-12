// The one way the app talks to the Nodd server. Errors carry the server's own sentence.
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/agency${path}`, {
    method, credentials: "same-origin",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || `The server answered ${r.status}.`);
  return j as T;
}

export type Me = { email: string; initials: string };
export type Stage = "Brief" | "Match" | "Scripts" | "Videos" | "Export" | "Done";
export type Campaign = {
  id: string; name: string; brand: string;
  creator: { id: string; name: string; photo: string | null } | null;
  stage: Stage; detail: string; status: "draft" | "pick" | "review" | "making" | "done"; task: string | null;
  due: string | null; created_at: string;
};
export type Campaigns = { campaigns: Campaign[]; stages: Stage[]; review: number };
export type Review = { items: Campaign[]; campaigns: Campaign[]; review: number };
export type BriefRead = { brand: string; product: string; category: string; goal: string; placement: string; title: string; summary: string };
export type Creator = { id: string; name: string; handle: string | null; photo: string | null };
