import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { leavePDF, tripPDF } from "../src/hr-pdf";
import type { Leave, Trip } from "../src/hr-model";
it("creates Korean leave form and merges original attachment pages", async () => {
  const bytes = readFileSync(
    "vendor/rhwp/rhwp-studio/public/fonts/NotoSansKR-Regular.woff2",
  );
  vi.stubGlobal("fetch", async () => new Response(bytes));
  try {
    const profile = {
      userId: "synthetic",
      name: "합성 직원",
      department: "시험팀",
      position: "시험직위",
      hireDate: "2024-01-01",
      phone: "010-0000-0000",
      revision: 1,
    };
    const l: Leave = {
      id: "draft",
      userId: profile.userId,
      profile,
      kind: "hourly",
      otherReason: "",
      start: "2026-11-12T15:00",
      end: "2026-11-12T16:00",
      days: 0.125,
      charge: 0.125,
      status: "submitted",
      createdDate: "2026-11-12",
      revision: 0,
      reviewNote: "",
    };
    expect(
      (
        await PDFDocument.load(
          await leavePDF(l, [], {
            userId: profile.userId,
            year: 2026,
            days: 15,
          }),
        )
      ).getPageCount(),
    ).toBe(1);
    const a = await PDFDocument.create();
    a.addPage([300, 400]);
    a.addPage([400, 300]);
    const trip: Trip = {
      id: "draft",
      userId: profile.userId,
      people: [{ ...profile, eligible: true }],
      content: "합성 출장내용",
      destination: "시험 장소",
      start: l.start,
      end: l.end,
      notes: "이동사항",
      createdDate: l.createdDate,
      attachments: [],
    };
    const result = await PDFDocument.load(
      await tripPDF(trip, [await a.save()]),
    );
    expect(result.getPageCount()).toBe(3);
    expect(result.getPage(1).getSize()).toEqual({ width: 300, height: 400 });
    expect(result.getPage(2).getSize()).toEqual({ width: 400, height: 300 });
  } finally {
    vi.unstubAllGlobals();
  }
}, 30000);
