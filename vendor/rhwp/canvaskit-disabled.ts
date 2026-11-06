// Canvas2D is the only renderer in this private document integration.
// The optional CanvasKit binary, network access and fallback workarounds are absent.
export class CanvasKitLayerRenderer {
  constructor() {
    throw new Error('이 문서 편집기는 Canvas2D 렌더러를 사용합니다.');
  }
}
