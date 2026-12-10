import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { LibOutcome } from "./type";

type Props = {
  /** 확인할 라이브러리. null이면 닫힘 */
  lib: LibOutcome | null;
  onCancel(): void;
  onConfirm(lib: LibOutcome): void;
};

/** 대량 변경으로 멈춘 라이브러리를 계속할지 한 번 더 묻는다 */
export function BackupConfirmDialog({ lib, onCancel, onConfirm }: Props) {
  return (
    <Dialog open={!!lib} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>파일 {lib?.pending}개를 옮기고 계속할까요?</DialogTitle>
          <DialogDescription>
            서버에서 바뀌거나 사라진 파일의 기존 백업 사본을 _변경전·_삭제됨 폴더로 옮기고 새 내용을 받습니다. 랜섬웨어 등으로 서버 파일이 망가진 것이 아닌지 먼저 확인하세요.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            취소
          </Button>
          <Button variant="destructive" onClick={() => lib && onConfirm(lib)}>
            계속
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
