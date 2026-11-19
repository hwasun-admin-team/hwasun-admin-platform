import { seoulDate, type Trip, type TripPerson } from "./hr-model";

export const evidenceGroups = { receipts: "현지 증빙영수증", distance: "거리산정", fuel: "유가 평균 공급 가격표" } as const;
export type EvidenceGroup = keyof typeof evidenceGroups;
export type EvidencePhoto = { id: string; name: string; dataUrl: string; size: number };
export type Fare = { date: string; transport: string; from: string; to: string; grade: string; payment: string; amount: string };
export type SettlementDraft = {
  tripId: string; personId: string; appliedOn: string;
  dailyStart: string; dailyEnd: string; mealStart: string; mealEnd: string;
  dailyRate: string; mealRate: string; deductions: string;
  lodgingStart: string; lodgingEnd: string; lodgingGrade: string; lodgingPayment: string; lodgingAmount: string; lodgingNote: string;
  fares: Fare[];
  carDate: string; carFrom: string; carTo: string; oilPrice: string; fuelType: string; distance: string; tolls: string; carReason: string; note: string;
  reportContent: string; reportAdvance: string; reportActual: string; reportExcess: string;
  photos: Record<EvidenceGroup, EvidencePhoto[]>;
};
export function newSettlement(trip?: Trip, person?: TripPerson): SettlementDraft {
  const start = trip?.start.slice(0, 10) ?? "", end = trip?.end.slice(0, 10) ?? "";
  return {
    tripId: trip?.id ?? "", personId: person?.userId ?? "", appliedOn: seoulDate(),
    dailyStart: start, dailyEnd: end, mealStart: start, mealEnd: end, dailyRate: "25000", mealRate: "25000", deductions: "0",
    lodgingStart: "", lodgingEnd: "", lodgingGrade: "", lodgingPayment: "", lodgingAmount: "", lodgingNote: "",
    fares: Array.from({ length: 4 }, () => ({ date: "", transport: "", from: "", to: "", grade: "", payment: "", amount: "" })),
    carDate: "", carFrom: "", carTo: "", oilPrice: "", fuelType: "휘발유", distance: "", tolls: "", carReason: "", note: "",
    reportContent: "", reportAdvance: "", reportActual: "", reportExcess: "", photos: { receipts: [], distance: [], fuel: [] },
  };
}
export function settlementContext(draft: SettlementDraft, trips: readonly Trip[], actorId: string, admin: boolean) {
  const tripsForActor = trips.filter(trip => trip.people.some(person => person.eligible && (admin || person.userId === actorId)));
  const trip = tripsForActor.find(trip => trip.id === draft.tripId);
  const people = trip?.people.filter(person => person.eligible && (admin || person.userId === actorId)) ?? [];
  return { trips: tripsForActor, trip, people, person: people.find(person => person.userId === draft.personId) };
}
function dateValue(value: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) throw new Error("기간의 날짜를 모두 선택하세요.");
  const date = Date.parse(value + "T00:00:00Z");
  if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== value) throw new Error("유효한 날짜를 선택하세요.");
  return date;
}
function days(start: string, end: string) {
  const count = (dateValue(end) - dateValue(start)) / 86400000 + 1;
  if (count < 1 || count > 366) throw new Error("기간은 시작일부터 1년 이내로 선택하세요.");
  return count;
}
function number(value: string, label: string, decimal = false) {
  if (!value.trim()) return 0;
  if (!(decimal ? /^\d+(\.\d{1,3})?$/ : /^\d+$/).test(value.trim())) throw new Error(`${label}의 숫자를 확인하세요.`);
  const result = Number(value);
  if (!Number.isFinite(result) || result > 1_000_000_000_000) throw new Error(`${label}의 입력 범위를 확인하세요.`);
  return result;
}
export function calculateSettlement(d: SettlementDraft) {
  if (!d.dailyRate.trim() || !d.mealRate.trim()) throw new Error("일비·식비 단가를 입력하세요. 지급액이 없으면 0을 입력하세요.");
  const dailyDays = days(d.dailyStart, d.dailyEnd), mealDays = days(d.mealStart, d.mealEnd);
  const deductions = number(d.deductions, "식사공제횟수");
  if (deductions > mealDays * 3) throw new Error("식사공제횟수는 하루 3회 이내로 입력하세요.");
  const daily = dailyDays * number(d.dailyRate, "일비 단가");
  // 기관 엑셀 J6: ROUND(단가 × 일수 - 단가 / 3 × 공제횟수, -1)
  const meals = Math.round((number(d.mealRate, "식비 단가") * (mealDays - deductions / 3)) / 10) * 10;
  const lodging = number(d.lodgingAmount, "숙박비");
  const fares = d.fares.reduce((sum, fare) => sum + number(fare.amount, "운임"), 0);
  const distance = number(d.distance, "이동거리", true), price = number(d.oilPrice, "유가", true);
  const efficiency = { "휘발유": 11.97, "경유": 12.52, LPG: 8.83 }[d.fuelType];
  if (!efficiency) throw new Error("유종을 선택하세요.");
  if (distance && !price) throw new Error("자가용 이동거리를 입력하면 유가도 입력하세요.");
  const fuel = Math.floor(distance * price / efficiency / 10) * 10;
  const tolls = number(d.tolls, "통행료 및 주차료");
  const total = daily + meals + lodging + fares + fuel + tolls;
  if (!Number.isSafeInteger(total)) throw new Error("정산금 합계의 입력 범위를 확인하세요.");
  return { daily, meals, lodging, fares, fuel, tolls, total };
}
export function validateSettlement(d: SettlementDraft, trips: readonly Trip[], actorId: string, admin: boolean) {
  const context = settlementContext(d, trips, actorId, admin);
  if (!actorId || !context.trip || !context.person) throw new Error("조회 가능한 출장과 여비 지급 대상 직원을 선택하세요.");
  dateValue(d.appliedOn);
  if ((d.lodgingStart || d.lodgingEnd) && dateValue(d.lodgingEnd) < dateValue(d.lodgingStart)) throw new Error("숙박기간을 확인하세요.");
  for (const fare of d.fares) if (fare.date) dateValue(fare.date);
  if (d.carDate) dateValue(d.carDate);
  return { ...context, amounts: calculateSettlement(d) };
}
export function evidenceImageType(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  if ([137,80,78,71,13,10,26,10].every((byte, i) => bytes[i] === byte)) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}
export async function readEvidencePhoto(file: File): Promise<EvidencePhoto> {
  if (!file.size || file.size > 10 * 1024 * 1024) throw new Error("사진은 한 장당 10MB 이내로 선택하세요.");
  const mime = evidenceImageType(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!mime) throw new Error("JPG, PNG, WebP 사진만 넣을 수 있습니다.");
  const bitmap = await createImageBitmap(file);
  const valid = bitmap.width > 0 && bitmap.height > 0 && bitmap.width * bitmap.height <= 40_000_000;
  bitmap.close();
  if (!valid) throw new Error("사진 크기는 4천만 화소 이내로 선택하세요.");
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("사진을 읽지 못했습니다. 다시 선택하세요."));
    reader.readAsDataURL(new Blob([file], { type: mime }));
  });
  return { id: crypto.randomUUID(), name: file.name, dataUrl, size: file.size };
}
