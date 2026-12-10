import type { ReactNode } from "react";

/** 설정 한 줄: 왼쪽 제목·설명, 오른쪽 조작 */
export function Row({ title, desc, children }: { title: string; desc?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-[69px] items-center gap-6 py-3.5">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-base font-semibold">{title}</span>
        {desc && <span className="text-sm text-muted-foreground">{desc}</span>}
      </div>
      {children}
    </div>
  );
}
