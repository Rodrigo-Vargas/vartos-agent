import { create } from "zustand";
import type { TaskFrontmatter, AgentEvent, Settings } from "./types";

interface AppStore {
  tasks: TaskFrontmatter[];
  setTasks: (tasks: TaskFrontmatter[]) => void;
  updateTask: (task: TaskFrontmatter) => void;
  removeTask: (id: string) => void;

  activeTab: "chat" | "kanban" | "settings";
  setActiveTab: (tab: "chat" | "kanban" | "settings") => void;

  activeChatSession: string | null;
  setActiveChatSession: (id: string | null) => void;

  schedulerBusy: boolean;
  schedulerTaskId: string | null;

  events: AgentEvent[];
  pushEvent: (e: AgentEvent) => void;

  settings: Settings | null;
  setSettings: (s: Settings) => void;
}

export const useStore = create<AppStore>((set) => ({
  tasks: [],
  setTasks: (tasks) => set({ tasks }),
  updateTask: (task) =>
    set((s) => ({
      tasks: s.tasks.some((t) => t.id === task.id)
        ? s.tasks.map((t) => (t.id === task.id ? task : t))
        : [...s.tasks, task],
    })),
  removeTask: (id) => set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) })),

  activeTab: "kanban",
  setActiveTab: (tab) => set({ activeTab: tab }),

  activeChatSession: null,
  setActiveChatSession: (id) => set({ activeChatSession: id }),

  schedulerBusy: false,
  schedulerTaskId: null,

  events: [],
  pushEvent: (e) => {
    if (e.type === "scheduler_status") {
      set({
        schedulerBusy: Boolean(e.busy),
        schedulerTaskId: e.taskId as string | null ?? null,
      });
    }
    set((s) => ({ events: [...s.events.slice(-199), e] }));
  },

  settings: null,
  setSettings: (s) => set({ settings: s }),
}));
