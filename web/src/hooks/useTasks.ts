import { useEffect, useCallback } from "react";
import { useStore } from "../store";
import type { SelectableToolName, TaskFrontmatter } from "../types";

export function useTasks() {
  const { tasks, setTasks } = useStore((s) => ({ tasks: s.tasks, setTasks: s.setTasks }));

  const fetchTasks = useCallback(async () => {
    const res = await fetch("/api/tasks");
    const data = await res.json() as TaskFrontmatter[];
    setTasks(data);
  }, [setTasks]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  const createTask = useCallback(async (
    title: string,
    description: string,
    options?: { conversationContext?: string; plannerTools?: SelectableToolName[]; executorTools?: SelectableToolName[]; enabledSkills?: string[] }
  ) => {
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        description,
        conversationContext: options?.conversationContext,
        plannerTools: options?.plannerTools,
        executorTools: options?.executorTools,
        enabledSkills: options?.enabledSkills,
      }),
    });
    return res.json() as Promise<TaskFrontmatter>;
  }, []);

  const approveTask = useCallback(async (id: string) => {
    await fetch(`/api/tasks/${id}/approve`, { method: "POST" });
  }, []);

  const requestChanges = useCallback(async (id: string, comment: string) => {
    await fetch(`/api/tasks/${id}/request-changes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comment }),
    });
  }, []);

  const retryTask = useCallback(async (id: string) => {
    await fetch(`/api/tasks/${id}/retry`, { method: "POST" });
  }, []);

  const answerClarification = useCallback(async (id: string, answer: string) => {
    await fetch(`/api/tasks/${id}/clarification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answer }),
    });
  }, []);

  const deleteTask = useCallback(async (id: string) => {
    await fetch(`/api/tasks/${id}`, { method: "DELETE" });
  }, []);

  return { tasks, fetchTasks, createTask, approveTask, requestChanges, retryTask, answerClarification, deleteTask };
}
