import { useState } from "react";
import type { ChatUpdate } from "../lib/chat-stream";
import { applyArtifact } from "../lib/react-response";

export type DocumentView = {
  turnId: string;
  documents: Map<string, string>;
  selected: string;
  open: boolean;
};

type Views = { saved?: DocumentView; draft?: DocumentView };

export function useDocuments(activeId: string | null) {
  const [views, setViews] = useState(new Map<string, Views>());
  const active = activeId ? views.get(activeId) : undefined;

  function changeView(change: Partial<Pick<DocumentView, "selected" | "open">>) {
    if (!activeId) return;
    setViews(current => {
      const entry = current.get(activeId);
      const key = entry?.draft ? "draft" : "saved";
      const view = entry?.[key];
      if (!view) return current;
      return new Map(current).set(activeId, { ...entry, [key]: { ...view, ...change } });
    });
  }

  function receiveDocument(id: string, turnId: string, update: Extract<ChatUpdate, { type: "artifactUpdate" }>) {
    setViews(current => {
      const entry = current.get(id);
      const previous = entry?.draft?.turnId === turnId ? entry.draft : undefined;
      const documents = new Map(previous?.documents);
      applyArtifact(documents, update);
      const draft = {
        turnId, documents, selected: previous?.selected ?? update.artifactId, open: previous?.open ?? true,
      };
      return new Map(current).set(id, { saved: entry?.saved, draft });
    });
  }

  // The last chunk can arrive before the agent reports a failure or the database write fails.
  function finishDocuments(id: string, turnId: string, success: boolean) {
    setViews(current => {
      const entry = current.get(id);
      if (entry?.draft?.turnId !== turnId) return current;
      const next = new Map(current);
      if (success) next.set(id, { saved: entry.draft });
      else if (entry.saved) next.set(id, { saved: { ...entry.saved, open: false } });
      else next.delete(id);
      return next;
    });
  }

  return { view: active?.draft ?? active?.saved, changeView, receiveDocument, finishDocuments };
}
