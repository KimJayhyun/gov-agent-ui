export const reactId = "agent-work:react";

export type ChatUpdate =
  | { type: "statusUpdate"; state: string; text: string; label?: string; replace?: boolean }
  | { type: "artifactUpdate"; artifactId: string; text: string; append: boolean; lastChunk: boolean };

// CLABI, CLOVA and /api/chat use JSON in SSE data fields.
export async function* readEvents(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop()!;
      for (const frame of frames) {
        const data = frame.split(/\r?\n/).filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).replace(/^ /, "")).join("\n");
        if (data.trim()) yield JSON.parse(data);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
