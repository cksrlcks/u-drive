import type { ReactNode } from "react";

/** 설정 페이지의 항목 묶음: 작은 제목 + 구분선으로 나뉜 Row들 */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-7 last:mb-0">
      <h3 className="mb-1 text-xs text-muted-foreground">{title}</h3>
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}
