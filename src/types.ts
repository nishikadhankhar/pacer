export type Priority = 'high' | 'medium' | 'low';
export type TaskStatus = 'pending' | 'done';

export interface Task {
  id: string;
  title: string;
  deadline: string; // ISO 8601 string
  category: string; // e.g., 'Work', 'Personal', 'Study'
  estimatedMinutes: number;
  userId: string;
  status: TaskStatus;
  priority: Priority;
  rank: number;
  reason: string;
  createdAt: string; // ISO string
  completedAt?: string | null;
}

export interface UserState {
  userId: string;
  latestNudge: string;
  updatedAt: string; // ISO string
}

export interface ParseTasksRequest {
  inputText: string;
  currentTasks: Task[];
  localTimeStr: string;
}

export interface ParseTasksResponse {
  parsedTasks: Omit<Task, 'id' | 'userId' | 'status' | 'createdAt'>[];
  reRankedTasks: Task[];
  nudge: string;
}
