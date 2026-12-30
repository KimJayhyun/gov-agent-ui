"use client";

import { useActionState, useState } from "react";
import { feedbackLabels, feedbackStatuses, type FeedbackStatus } from "../../../lib/feedback/contract";
import { login, logout, updateStatus } from "./actions";

function useAdminAction(run: (data: FormData) => Promise<string | void>, failure: string) {
  return useActionState(async (_: unknown, data: FormData) => {
    try {
      return { error: await run(data) || "", disconnected: false };
    } catch {
      return { error: failure, disconnected: true };
    }
  }, { error: "", disconnected: false });
}

function Notice({ error, disconnected }: { error: string; disconnected: boolean }) {
  if (!error) return null;
  return (
    <span role="alert">
      {error} {disconnected && <button type="button" onClick={() => window.location.reload()}>다시 조회</button>}
    </span>
  );
}

export function LogoutForm() {
  const [notice, action, pending] = useAdminAction(logout, "로그아웃 결과를 확인하지 못했습니다.");
  return (
    <form action={action}>
      <button disabled={pending}>로그아웃</button>
      <Notice {...notice} />
    </form>
  );
}

export function LoginForm() {
  const [notice, action, pending] = useAdminAction(login, "로그인 결과를 확인하지 못했습니다.");
  return (
    <form action={action}>
      <input name="password" type="password" aria-label="관리자 비밀번호" placeholder="관리자 비밀번호"
        autoComplete="current-password" required />
      <button disabled={pending}>로그인</button>
      <Notice {...notice} />
    </form>
  );
}

export function StatusForm({ id, status }: { id: number; status: FeedbackStatus }) {
  const [selected, setSelected] = useState<string>(status);
  const [notice, action, pending] = useAdminAction(updateStatus, "저장 결과를 확인하지 못했습니다. 현재 상태를 다시 조회해 주세요.");
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="previous" value={status} />
      <select name="status" aria-label={`#${id} 처리 상태`} value={selected}
        disabled={pending} onChange={event => setSelected(event.target.value)}>
        {feedbackStatuses.map(value => <option key={value} value={value}>{feedbackLabels[value]}</option>)}
      </select>
      <button disabled={pending || notice.disconnected || selected === status}>{pending ? "저장 중…" : "저장"}</button>
      <Notice {...notice} />
    </form>
  );
}
