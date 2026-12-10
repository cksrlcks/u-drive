import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { resultText } from "./lib/resultText";
import type { BackupResult } from "./type";

type Props = {
  result: BackupResult | null;
  open: boolean;
  onClose(): void;
};

/** 마지막 백업에서 실패한 파일과 건너뛴 라이브러리 */
export function BackupLogDialog({ result, open, onClose }: Props) {
  const encrypted = result?.libraries.filter((l) => l.status === "encrypted") ?? [];
  return (
    <Dialog open={open && !!result} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>백업 로그</DialogTitle>
          <DialogDescription>{result && resultText(result)}</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[50vh] flex-col gap-4 overflow-y-auto text-sm">
          {!!result?.failures.length && (
            <section>
              <h3 className="mb-1.5 text-xs text-muted-foreground">받지 못한 파일 {result.failures.length}개 · 다음 백업 때 다시 받습니다</h3>
              <ul className="flex flex-col gap-1.5">
                {result.failures.map((f) => (
                  <li key={f.path} className="flex flex-col">
                    <span className="break-all">{f.path}</span>
                    <span className="text-xs text-muted-foreground">{f.reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {encrypted.length > 0 && (
            <section>
              <h3 className="mb-1.5 text-xs text-muted-foreground">건너뛴 암호화 라이브러리 {encrypted.length}개 · 내용을 받을 수 없습니다</h3>
              <ul className="flex flex-col gap-1">
                {encrypted.map((l) => (
                  <li key={l.id} className="break-all">
                    {l.owner}/{l.name}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!result?.failures.length && encrypted.length === 0 && <p className="text-muted-foreground">실패한 파일이 없습니다.</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            닫기
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
