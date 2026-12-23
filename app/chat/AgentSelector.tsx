import { Fragment } from "react";
import type { AgentOption } from "../../lib/chat-history";
import styles from "../chat.module.css";

type AgentSelectorProps = {
  agents: AgentOption[];
  agentId: string | undefined;
  agentLabel: string | undefined;
  agentLocked: boolean;
  onSelect: (id: string) => void;
};

export function AgentSelector({
  agents,
  agentId,
  agentLabel,
  agentLocked,
  onSelect,
}: AgentSelectorProps) {
  if (agentLocked && agentLabel) {
    return (
      <span className={styles.conversationAgent} title={agentLabel}>
        {agentLabel}
      </span>
    );
  }
  if (!agents.length) return null;

  return (
    <div className={styles.agentPicker}>
      <select
        className={styles.agentSelect}
        aria-label="에이전트 선택"
        value={agentId ?? ""}
        onChange={(event) => onSelect(event.target.value)}
      >
        {agents.map(({ id, label, separateAfter }, index) => (
          <Fragment key={id}>
            <option value={id}>{label}</option>
            {separateAfter && index < agents.length - 1 && <hr />}
          </Fragment>
        ))}
      </select>
    </div>
  );
}
