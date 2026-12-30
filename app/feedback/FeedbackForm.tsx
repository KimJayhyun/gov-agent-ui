"use client";

import { useActionState, useRef, useState } from "react";
import { feedbackCategories, feedbackLimit, parseFeedback } from "../../lib/feedback/contract";
import { submitFeedback } from "./actions";
import styles from "./feedback.module.css";

export function FeedbackForm() {
  const lastSubmission = useRef<{ category: string; content: string; key: string } | null>(null);
  const [result, action, pending] = useActionState(async (_: unknown, data: FormData) => {
    // Reuse the key if the server saved the feedback but its response was lost.
    const feedback = parseFeedback(data);
    if (feedback.error) return { error: feedback.error };
    const previous = lastSubmission.current;
    const key = previous?.category === feedback.category && previous.content === feedback.content
      ? previous.key : crypto.getRandomValues(new Uint32Array(4)).join("-");
    lastSubmission.current = { ...feedback, key };
    try {
      return await submitFeedback(data, key);
    } catch {
      return { error: "접수 결과를 확인하지 못했습니다. 연결을 확인하고 다시 보내 주세요." };
    }
  }, null);
  const [category, setCategory] = useState<string>(feedbackCategories[0]);
  const [content, setContent] = useState("");

  if (result && "id" in result) {
    return (
      <div role="status">
        <h1>의견이 접수되었습니다</h1>
        <p>접수 번호 <strong>#{result.id}</strong></p>
        <a className={styles.primary} href="/feedback">다른 의견 제출하기</a>
      </div>
    );
  }

  return (
    <form action={action}>
      <h1>의견 제출</h1>
      <p>AI 도우미를 사용하면서 불편했던 점이나 필요한 기능을 알려주세요.</p>
      <fieldset disabled={pending}>
        <legend>의견 유형</legend>
        <div className={styles.options}>
          {feedbackCategories.map((value) => (
            <label key={value}>
              <input type="radio" name="category" value={value}
                checked={category === value} onChange={() => setCategory(value)} />
              {value}
            </label>
          ))}
        </div>
      </fieldset>
      <label htmlFor="content">의견 내용</label>
      <textarea id="content" name="content" rows={8} required maxLength={feedbackLimit}
        readOnly={pending} value={content} onChange={(event) => setContent(event.target.value)}
        aria-describedby="hint" placeholder="예) 이전 대화를 키워드로 검색하고 싶어요." />
      <div className={styles.hint} id="hint">
        <span>개인정보나 기밀 정보는 입력하지 마세요.</span>
        <span>{content.length} / {feedbackLimit.toLocaleString("ko-KR")}</span>
      </div>
      {result && <p role="alert">{result.error}</p>}
      <button className={styles.primary} disabled={pending || !content.trim()}>
        {pending ? "접수 중…" : "의견 제출"}
      </button>
    </form>
  );
}
