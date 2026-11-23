import { useEffect, useRef, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";

// Mobile browsers hand a capture input to the device camera. A touch-enabled
// laptop still needs a webcam preview, even if its primary pointer is coarse.
export function usesNativePhotoCamera() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function cameraFailure(error: unknown) {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "브라우저에서 카메라 사용을 허용하거나 앨범에서 사진을 선택하세요.";
  if (name === "NotFoundError") return "연결된 카메라가 없습니다. 앨범에서 사진을 가져올 수 있습니다.";
  if (name === "NotReadableError") return "카메라를 사용하는 다른 앱을 닫고 다시 시도하거나 앨범에서 사진을 선택하세요.";
  return "카메라를 열지 못했습니다. 연결을 확인하거나 앨범에서 사진을 선택하세요.";
}

export function EvidencePhotoCamera({ onPhoto, onAlbum, onClose }: {
  onPhoto: (photo: File) => void;
  onAlbum: () => void;
  onClose: () => void;
}) {
  const preview = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const video = preview.current!;
    let active = true;
    let stream: MediaStream | undefined;
    function stop() {
      active = false;
      for (const track of stream?.getTracks() ?? []) {
        track.removeEventListener("ended", interrupted);
        track.stop();
      }
      stream = undefined;
      video.srcObject = null;
    }
    function fail(message: string) {
      if (!active) return;
      stop();
      setReady(false);
      setError(message);
    }
    function interrupted() { fail("카메라 연결이 끊겼습니다. 다시 열거나 앨범에서 사진을 선택하세요."); }
    function leaving() { fail("다른 화면으로 이동하여 촬영을 종료했습니다. 카메라를 다시 열어 주세요."); }
    function hidden() { if (document.hidden) leaving(); }
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        fail("이 브라우저에서 카메라를 열 수 없습니다. 앨범에서 사진을 가져올 수 있습니다.");
        return;
      }
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1920 } },
        });
        if (!active || !video.isConnected) {
          media.getTracks().forEach(track => track.stop());
          return;
        }
        stream = media;
        stream.getVideoTracks().forEach(track => track.addEventListener("ended", interrupted));
        video.srcObject = stream;
        await video.play();
        if (active) setReady(true);
      } catch (cause) { fail(cameraFailure(cause)); }
    }
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leaving);
    void start();
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leaving);
      stop();
    };
  }, [attempt]);

  function capture() {
    const video = preview.current;
    if (!ready || capturing || !video?.videoWidth || !video.videoHeight) return;
    setCapturing(true);
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    try {
      const context = canvas.getContext("2d");
      if (!context) throw new Error();
      context.drawImage(video, 0, 0);
      canvas.toBlob(blob => {
        if (!video.isConnected || !video.srcObject || document.hidden) return;
        if (blob) {
          onPhoto(new File([blob], "영수증-" + Date.now() + ".jpg", { type: "image/jpeg" }));
        } else {
          setCapturing(false);
          setError("사진을 만들지 못했습니다. 다시 촬영하거나 앨범에서 사진을 선택하세요.");
        }
      }, "image/jpeg", .95);
    } catch {
      setCapturing(false);
      setError("사진을 만들지 못했습니다. 다시 촬영하거나 앨범에서 사진을 선택하세요.");
    }
  }
  return <InventoryDialog title="사진 찍기" onClose={onClose}>
    <video className="si-evidence-camera-preview" ref={preview} aria-label="카메라 미리보기" autoPlay playsInline muted hidden={!!error && !ready} />
    {error ? <p role="alert">{error}</p> : ready ? <p>영수증의 글줄을 수평으로 맞추고 금액이 선명하게 보일 때 촬영하세요.</p> : <p role="status">카메라를 여는 중입니다.</p>}
    <div className="si-actions">
      {error && !ready && typeof navigator.mediaDevices?.getUserMedia === "function" ? <button type="button" className="si-primary"
        onClick={() => { setError(""); setAttempt(n => n + 1); }}>카메라 다시 열기</button> :
        <button type="button" className="si-primary" disabled={!ready || capturing} onClick={capture}>
        <span aria-hidden="true">📷</span> 촬영해서 가져오기
      </button>}
      <button type="button" onClick={onAlbum}><span aria-hidden="true">🖼️</span> 앨범에서 가져오기</button>
    </div>
  </InventoryDialog>;
}
