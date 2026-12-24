import type { ReactNode } from "react";

export function TodayPanelHeading({ className, children, onBack, disabled, mobileBack }: {
  className: string;
  children: ReactNode;
  onBack: () => void;
  disabled?: boolean;
  mobileBack: boolean;
}) {
  return <div className={"today-panel-heading " + className}>
    <button type="button" className="today-panel-back" onClick={onBack} disabled={disabled}
      data-mobile-back={mobileBack ? "" : undefined}>
      <span aria-hidden="true">⬅️</span>뒤로가기
    </button>
    {children}
  </div>;
}
