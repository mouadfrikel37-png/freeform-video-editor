import { openDB, type IDBPDatabase } from "idb";
import type { Project, ProjectSummary } from "./types";

/** Everything is kept in this browser profile on this computer. Nothing is sent anywhere. */
let dbp: Promise<IDBPDatabase> | null = null;
const db = () =>
  (dbp ??= openDB("trimline", 1, {
    upgrade(d) {
      d.createObjectStore("projects", { keyPath: "id" });
      d.createObjectStore("handles");
      d.createObjectStore("cache");
      d.createObjectStore("settings");
    },
  }));

export async function listProjects(): Promise<ProjectSummary[]> {
  const all = (await (await db()).getAll("projects")) as Project[];
  return all
    .map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt, updatedAt: p.updatedAt, assetCount: p.assets.length, clipCount: p.clips.length }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
export const getProject = async (id: string) => ((await (await db()).get("projects", id)) as Project | undefined) ?? null;
export const putProject = async (p: Project) => void (await (await db()).put("projects", p));
export async function deleteProject(id: string) {
  const d = await db();
  const p = (await d.get("projects", id)) as Project | undefined;
  for (const a of p?.assets ?? []) await d.delete("handles", a.id);
  await d.delete("projects", id);
}

export const getHandle = async (assetId: string) => (await (await db()).get("handles", assetId)) as FileSystemFileHandle | undefined;
export const putHandle = async (assetId: string, h: FileSystemFileHandle) => void (await (await db()).put("handles", h, assetId));
export const deleteHandle = async (assetId: string) => void (await (await db()).delete("handles", assetId));

export const cacheGet = async <T>(key: string) => (await (await db()).get("cache", key)) as T | undefined;
export const cacheSet = async (key: string, value: unknown) => void (await (await db()).put("cache", value, key));
export async function cacheClear(prefix?: string) {
  const d = await db();
  if (!prefix) return void (await d.clear("cache"));
  for (const k of await d.getAllKeys("cache")) if (String(k).startsWith(prefix)) await d.delete("cache", k);
}
export async function cacheStats(): Promise<Record<string, number>> {
  const d = await db();
  const out: Record<string, number> = {};
  for (const k of await d.getAllKeys("cache")) {
    const kind = String(k).split(":")[0] ?? "other";
    out[kind] = (out[kind] ?? 0) + 1;
  }
  return out;
}

export const settingGet = async <T>(key: string, fallback: T) => ((await (await db()).get("settings", key)) as T | undefined) ?? fallback;
export const settingSet = async (key: string, value: unknown) => void (await (await db()).put("settings", value, key));
