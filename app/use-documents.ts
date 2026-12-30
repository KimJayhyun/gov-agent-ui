import { useState } from "react";
import type { Conversation } from "../lib/chat-history";
import type { ChatUpdate } from "../lib/chat-stream";
import { applyArtifact } from "../lib/react-response";

type Panel = { open: boolean; chat?: boolean; version?: number; selected?: string; draft?: Map<string, string> };

export function useDocuments(conversation: Conversation | undefined, activeId: string | null) {
  const [panels, setPanels] = useState(new Map<string, Panel>());
  const panel = activeId ? panels.get(activeId) : undefined;
  const versions = conversation?.documents ?? [];
  const documents = panel?.draft ?? new Map(versions.map(doc => [doc.artifactId, doc.text]));
  const selected = panel?.selected && documents.has(panel.selected) ? panel.selected
    : versions.at(-1)?.artifactId ?? "";
  const view = documents.size ? {
    documents, selected, version: panel?.version, chat: panel?.chat, open: panel?.open ?? false, streaming: !!panel?.draft,
    versions: versions.filter(doc => doc.artifactId === selected),
  } : undefined;

  const latest = view?.versions.at(-1);
  const past = !!view?.open && !!view.version && view.version !== latest?.version;
  const target = view?.open && !view.streaming && !past ? latest : undefined;

  function changeView(change: Partial<Omit<Panel, "draft">>) {
    if (!activeId) return;
    setPanels(current => new Map(current).set(activeId, {
      open: false, ...current.get(activeId), ...change,
      ...(change.open === false || change.selected ? { version: undefined, chat: false } : {}),
    }));
  }

  function receiveDocument(id: string, update: Extract<ChatUpdate, { type: "artifactUpdate" }>) {
    setPanels(current => {
      const previous = current.get(id);
      const draft = new Map(previous?.draft);
      applyArtifact(draft, update);
      const next = previous?.draft ? { ...previous, draft } : { draft, open: true, selected: update.artifactId };
      return new Map(current).set(id, next);
    });
  }

  function finishDocuments(id: string, success: boolean) {
    setPanels(current => {
      const entry = current.get(id);
      if (!entry?.draft) return current;
      return new Map(current).set(id, {
        open: success && entry.open,
        selected: success ? entry.selected : undefined,
      });
    });
  }
  function removePanels(ids: Set<string>) {
    setPanels(current => {
      const next = new Map(current);
      for (const id of ids) next.delete(id);
      return next;
    });
  }
  return { view, target, past, changeView, receiveDocument, finishDocuments, removePanels };
}

export type DocumentView = NonNullable<ReturnType<typeof useDocuments>["view"]>;
