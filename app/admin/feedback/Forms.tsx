"use client";

import { useActionState, useState } from "react";
import { feedbackStatuses, type FeedbackStatus } from "../../../lib/feedback-contract";
import { login, updateStatus } from "./actions";

export function LoginForm() {
  const [error, action, pending] = useActionState(login, "");
  return (
    <form action={action}>
      <input name="password" type="password" aria-label="관리자 비밀번호" placeholder="관리자 비밀번호"
        autoComplete="current-password" required />
      <button disabled={pending}>로그인</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

export function StatusForm({ id, status }: { id: number; status: FeedbackStatus }) {
  const [selected, setSelected] = useState<string>(status);
  const [error, action, pending] = useActionState(updateStatus, "");
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="previous" value={status} />
      <select name="status" aria-label={`#${id} 처리 상태`} value={selected}
        disabled={pending} onChange={event => setSelected(event.target.value)}>
        {feedbackStatuses.map(value => <option key={value}>{value}</option>)}
      </select>
      <button disabled={pending || selected === status}>{pending ? "저장 중…" : "저장"}</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}
