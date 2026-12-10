import { cn } from "cn";

/** 설정 화면의 작은 버튼 */
export const btn = "h-8 shrink-0 rounded-[10px] border bg-card px-3 text-sm outline-none focus-visible:ring-2";
export const btnOutline = cn(btn, "border-border hover:bg-muted focus-visible:ring-primary/40 disabled:pointer-events-none disabled:opacity-50");
