import type { TaskFrontmatter } from "../types";

interface TaskCardProps {
  task: TaskFrontmatter;
  onClick: () => void;
}

const PRIORITY_COLOR: Record<string, string> = {
  high: "#ff4d4f",
  medium: "#faad14",
  low: "#52c41a",
};

const STATUS_LABEL: Record<string, string> = {
  backlog: "Backlog",
  planning: "Planning",
  plan_review: "Plan Review",
  approved: "Approved",
  executing: "Executing",
  needs_clarification: "Needs Clarification",
  done: "Done",
};

export function TaskCard({ task, onClick }: TaskCardProps) {
  return (
    <div
      onClick={onClick}
      style={{
        background: "#fff",
        border: "1px solid #e0e0e0",
        borderRadius: 6,
        padding: "10px 12px",
        cursor: "pointer",
        marginBottom: 6,
        boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
        <span style={{ fontWeight: 500, fontSize: 13, flex: 1 }}>{task.title}</span>
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: PRIORITY_COLOR[task.priority] ?? "#ccc",
            flexShrink: 0,
            marginTop: 4,
          }}
        />
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 6, fontSize: 11, color: "#888" }}>
        <span>{task.id.slice(-8)}</span>
        {task.revision > 0 && <span>rev {task.revision}</span>}
        {task.lock.held_by && (
          <span style={{ color: "#faad14" }}>⚙ running</span>
        )}
        {task.needs_retry && (
          <span style={{ color: "#d4380d", fontWeight: 600 }}>retry needed</span>
        )}
        {task.errors.length > 0 && (
          <span style={{ color: "#cf1322" }}>{task.errors.length} error{task.errors.length === 1 ? "" : "s"}</span>
        )}
        <span style={{ marginLeft: "auto" }}>
          {new Date(task.updated_at).toLocaleDateString()}
        </span>
      </div>
    </div>
  );
}

export { STATUS_LABEL };
