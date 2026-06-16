import { useEffect, useRef } from "react";
import { useStore } from "../store";
import type { AgentEvent, TaskFrontmatter } from "../types";

function sendNotification(title: string, body: string) {
  if (Notification.permission === "granted") {
    new Notification(title, { body, icon: "/favicon.ico" });
  }
}

function requestNotificationPermission() {
  if ("Notification" in window && Notification.permission === "default") {
    void Notification.requestPermission();
  }
}

export function useWebSocket() {
  const pushEvent = useStore((s) => s.pushEvent);
  const updateTask = useStore((s) => s.updateTask);
  const removeTask = useStore((s) => s.removeTask);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    requestNotificationPermission();
  }, []);

  useEffect(() => {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      const event = JSON.parse(ev.data as string) as AgentEvent;
      pushEvent(event);
      if (event.type === "task_updated") {
        const task = event.task as TaskFrontmatter;
        updateTask(task);

        if (task.status === "plan_review") {
          sendNotification(
            "Plan ready for review",
            `Task "${task.title}" is waiting for your approval.`
          );
        } else if (task.status === "done") {
          sendNotification(
            "Task completed",
            `Task "${task.title}" has been completed successfully.`
          );
        } else if (task.needs_retry) {
          sendNotification(
            "Task needs attention",
            `Task "${task.title}" encountered an error and needs a retry.`
          );
        }
      } else if (event.type === "task_deleted") {
        removeTask(event.id as string);
      }
    };

    ws.onclose = () => {
      // Reconnect after a delay
      setTimeout(() => wsRef.current === ws && window.location.reload(), 3000);
    };

    return () => {
      wsRef.current = null;
      ws.close();
    };
  }, [pushEvent, updateTask, removeTask]);

  return wsRef;
}
