import { useEffect, useState, type ComponentProps } from "react";

type MapComponent = typeof import("./staff-workflow-map-view").StaffWorkflowMap;

export function StaffWorkflowMapEntry(props: ComponentProps<MapComponent>) {
  const [MapView, setMapView] = useState<MapComponent | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    import("./staff-workflow-map-view").then(module => {
      if (current) setMapView(() => module.StaffWorkflowMap);
    }).catch(() => {
      if (current) setFailed(true);
    });
    return () => { current = false; };
  }, []);

  if (MapView) return <MapView {...props} />;
  if (failed) return <section aria-label="공유 업무 지도">
    <p role="alert">업무 지도를 불러오지 못했습니다.</p>
    <button type="button" onClick={() => window.location.reload()}>페이지 새로고침</button>
  </section>;
  return <p role="status">업무 지도를 불러오는 중입니다.</p>;
}
