// 창 밖 끌기(OS 끌기)가 진행 중인지. 끌기를 앱 위에 도로 놓아도 업로드되지 않게 DropZone이 본다
let active = false;

export const isDragOutActive = () => active;
export const setDragOutActive = (v: boolean) => {
  active = v;
};
