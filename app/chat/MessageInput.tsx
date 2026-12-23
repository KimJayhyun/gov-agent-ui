import type { FormEvent, KeyboardEvent, ReactNode, Ref } from "react";
import styles from "../chat.module.css";

type MessageInputProps = {
  input: Ref<HTMLTextAreaElement>;
  draft: string;
  sending: boolean;
  canSend: boolean;
  hasPendingTask: boolean;
  onChange: (value: string) => void;
  onSend: (message: string) => void;
  children: ReactNode;
};

export function MessageInput({
  input,
  draft,
  sending,
  canSend,
  hasPendingTask,
  onChange,
  onSend,
  children,
}: MessageInputProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSend(draft);
  }

  function handleInputKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing &&
      event.keyCode !== 229
    ) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <>
      <form className={styles.composer} onSubmit={handleSubmit}>
        <label htmlFor="chat-input" className={styles.visuallyHidden}>
          메시지
        </label>
        <textarea
          id="chat-input"
          ref={input}
          value={draft}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleInputKey}
          placeholder={
            hasPendingTask ? "추가 질문에 답해 주세요" : "질문을 입력하세요"
          }
          enterKeyHint="send"
          aria-describedby="chat-keyboard-hint"
          rows={2}
        />
        <div className={styles.composerActions}>
          {children}
          <button
            type="submit"
            className={styles.submit}
            aria-label={sending ? "전송 중" : "보내기"}
            disabled={!canSend || sending || !draft.trim()}
          >
            <span className={styles.sendIcon} aria-hidden="true" />
          </button>
        </div>
      </form>
      <p id="chat-keyboard-hint" className={styles.visuallyHidden}>
        Enter로 전송하고 Shift + Enter로 줄을 바꿀 수 있습니다.
      </p>
    </>
  );
}
