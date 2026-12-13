// The editor's state. The project lives in a Zustand store with undo/redo (zundo) and Immer, as in Razvan's
// src/store/projectStore.ts (adopted: apply/update/load, coalescing quick repeats, one undo step per gesture).
// The playhead, selection, zoom and playback are UI state, never in the undo history.
import { create } from "zustand";
import { temporal } from "zundo";
import { produce, type Draft } from "immer";
import type { Project, Sel } from "./types";

const EMPTY: Project = { size: "720x1280", fps: 24, items: [], music: null, music_in_film: false, treatment_id: null, fixed_texts: [], editor: { v: 1, layers: [], audio: [], film: { gain: 0, muted: false }, tracks: [], captions: null } };

type ProjectState = {
  project: Project;
  apply: (op: (p: Project) => Project, coalesceKey?: string) => void;
  update: (recipe: (d: Draft<Project>) => void, coalesceKey?: string) => void;
  load: (p: Project) => void;
};
const COALESCE_MS = 1000;
let lastKey: string | undefined, lastTime = 0;

export const useProject = create<ProjectState>()(temporal((set, get) => ({
  project: EMPTY,
  apply: (op, k) => commit(op(get().project), k),
  update: (recipe, k) => commit(produce(get().project, recipe), k),
  load: (p) => { lastKey = undefined; set({ project: p }); useProject.temporal.getState().clear(); },
}), { partialize: (s) => ({ project: s.project }), equality: (a, b) => a.project === b.project, limit: 200 }));

function commit(next: Project, k?: string) {
  if (next === useProject.getState().project) return;
  const t = Date.now(), merge = k !== undefined && k === lastKey && t - lastTime < COALESCE_MS;
  lastKey = k; lastTime = t;
  if (merge) { const h = useProject.temporal.getState(); h.pause(); try { useProject.setState({ project: next }); } finally { h.resume(); } }
  else useProject.setState({ project: next });
}
let gestureStart: Project | null = null;
/** A drag on the timeline or on the picture: one undo step from its start to its end. */
export function beginGesture() { if (gestureStart) return; gestureStart = useProject.getState().project; lastKey = undefined; useProject.temporal.getState().pause(); }
export function endGesture() {
  if (!gestureStart) return;
  const start = gestureStart, final = useProject.getState().project;
  gestureStart = null;
  if (final === start) { useProject.temporal.getState().resume(); return; }
  useProject.setState({ project: start });
  useProject.temporal.getState().resume();
  useProject.setState({ project: final });
}
export const undo = () => useProject.temporal.getState().undo();
export const redo = () => useProject.temporal.getState().redo();

type UiState = {
  t: number; playing: boolean; sel: Sel; pps: number; safe: boolean; dirty: boolean; snap: boolean; loop: boolean;
  set: (p: Partial<Omit<UiState, "set">>) => void;
};
export const useUi = create<UiState>()((set) => ({ t: 0, playing: false, sel: null, pps: 40, safe: true, dirty: false, snap: true, loop: false, set: (p) => set(p) }));
useProject.subscribe((s, prev) => { if (s.project !== prev.project && prev.project !== EMPTY && s.project.items.length) useUi.getState().set({ dirty: true }); });
