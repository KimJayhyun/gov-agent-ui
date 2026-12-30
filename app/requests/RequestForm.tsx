"use client";

import { useActionState, useRef, useState } from "react";
import { requestCategories, requestLimit } from "../../lib/request-contract";
import { submitRequest } from "./actions";
import styles from "./requests.module.css";

export function RequestForm() {
  const key = useRef<string | null>(null);
  const [result, action, pending] = useActionState(async (_: unknown, data: FormData) => {
    // Reuse the key if the server saved the request but its response was lost.
    key.current ??= crypto.getRandomValues(new Uint32Array(4)).join("-");
    try {
      return await submitRequest(data, key.current);
    } catch {
      return { error: "접수 결과를 확인하지 못했습니다. 연결을 확인하고 다시 보내 주세요." };
    }
  }, null);
  const [category, setCategory] = useState<string>(requestCategories[0]);
  const [content, setContent] = useState("");

  if (result && "id" in result) {
    return (
      <div role="status">
        <h1>요청이 접수되었습니다</h1>
        <p>접수 번호 <strong>#{result.id}</strong></p>
        <a className={styles.primary} href="/requests">새 요청 작성하기</a>
      </div>
    );
  }

  return (
    <form action={action} onChange={() => { key.current = null; }}>
      <h1>요청 보내기</h1>
      <p>AI 도우미를 사용하면서 불편했던 점이나 필요한 기능을 알려주세요.</p>
      <fieldset disabled={pending}>
        <legend>요청 유형</legend>
        <div className={styles.options}>
          {requestCategories.map((value) => (
            <label key={value}>
              <input type="radio" name="category" value={value}
                checked={category === value} onChange={() => setCategory(value)} />
              {value}
            </label>
          ))}
        </div>
      </fieldset>
      <label htmlFor="content">요청 내용</label>
      <textarea id="content" name="content" rows={8} required maxLength={requestLimit}
        readOnly={pending} value={content} onChange={(event) => setContent(event.target.value)}
        aria-describedby="hint" placeholder="예) 이전 대화를 키워드로 검색하고 싶어요." />
      <div className={styles.hint} id="hint">
        <span>개인정보나 기밀 정보는 입력하지 마세요.</span>
        <span>{content.length} / {requestLimit.toLocaleString("ko-KR")}</span>
      </div>
      {result && <p role="alert">{result.error}</p>}
      <button className={styles.primary} disabled={pending || !content.trim()}>
        {pending ? "접수 중…" : "요청 보내기"}
      </button>
    </form>
  );
}
