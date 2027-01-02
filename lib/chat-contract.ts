export type ChatRequest = {
  message: string;
} & (
  | { contextId?: string; taskId?: never }
  | { contextId: string; taskId: string }
);

type ChatTask = {
  contextId: string;
  taskId: string;
};

export type ChatResponse =
  | (ChatTask & {
      status: "completed" | "input_required";
      sources?: import("./sources").Source[];
      documents?: Map<string, string>;
      text: string;
    })
  | {
      status: "error";
      code: "task_failed";
      text: string;
      contextId: string;
      taskId: string;
    }
  | {
      status: "error";
      code: "server_error" | "upstream_error" | "timeout";
      text: string;
    };
