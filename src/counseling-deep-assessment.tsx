import {
  generations,
  networkEdges,
  networkIssues,
  networkLayout,
  relationTypes,
  unknownAnswers,
} from "./counseling-network";
import {
  EnvironmentAssessment,
  environmentPrintEntries,
  type MobilityReference,
} from "./counseling-environment-assessment";
import {
  ParticipationAssessment,
  participationPrintEntries,
} from "./counseling-participation-assessment";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import "./counseling-deep-assessment.css";

type Scope = { client: SupabaseClient; projectId: string };
type Entry = Record<string, string>;
type Values = Record<string, string | Entry[]>;
type Assessment = {
  revision: number;
  allowed: string[];
  sections: Record<string, Values>;
  canEdit: boolean;
  canPrint: boolean;
  name?: string;
  date?: string;
  staff?: string;
  contacts: Entry[];
  supportContacts?: Entry[];
  mobilityReference?: MobilityReference;
  networkHistory?: { id: string; at: string; status: string }[];
  networkVersion?: Values;
};
type Field = [key: string, label: string, options?: string[]];
const onset: Field[] = [
  ["type", "장애 발생 시기", ["선천적", "후천적", "미확인", "응답하지 않음"]],
  ["year", "장애 발생 연도 (알고 있는 경우)"],
  ["cause", "장애 발생 원인 (필요한 경우)"],
];
const acquired: Field[] = [
  ["beforeWork", "장애가 발생하기 전에는 어떤 일을 하셨나요?"],
  ["beforeActivities", "이전에 즐겨 했던 활동은 무엇인가요?"],
  ["social", "이전의 직업 및 사회생활 경험은 어떠셨나요?"],
  ["changes", "장애 발생 이후 일상생활에서 달라진 점은 무엇인가요?"],
  ["restart", "이전에 하던 활동 중 다시 해보고 싶은 것이 있나요?"],
  ["difficulty", "현재 생활에서 어려움을 느끼는 부분은 무엇인가요?"],
];
const equipment = [
  "휠체어",
  "보행기",
  "지팡이",
  "보청기",
  "의사소통 보조기기",
  "의수 및 의족",
  "기타",
  "사용하지 않음",
];
const yesNo = ["예", "아니요", "미확인", "응답하지 않음"];
const sources = [
  "가족",
  "활동지원사",
  "장애인평생교육원",
  "장애인복지관",
  "주간활동서비스기관",
  "직업재활시설",
  "병원 및 의료기관",
  "정신건강복지센터",
  "행정복지센터",
  "장애인 관련 협회",
  "종교기관",
  "친구 및 지인",
  "기타 지역사회 자원",
  "기타 지역사회 자원",
];
const bonds = [
  "안정적인 지원관계",
  "제한적인 지원관계",
  "갈등 또는 어려움이 있는 관계",
  "향후 연계가 필요한 관계",
];
const groups: { key: string; title: string; fields: Field[] }[] = [
  {
    key: "disability",
    title: "장애 관련 지원",
    fields: [
      ["barriers", "교육 참여 시 불편한 점"],
      ["facilities", "필요한 편의시설 및 지원사항"],
    ],
  },
  { key: "onset", title: "장애 발생 시기", fields: onset },
  {
    key: "health",
    title: "건강 및 안전 지원",
    fields: [
      ["condition", "교육 참여에 영향을 주는 질환 또는 건강 문제"],
      ["treatment", "정기적인 치료 여부", yesNo],
      ["pain", "통증 및 피로"],
      ["limits", "신체활동 제한"],
      ["requests", "기타 건강 관련 요청사항"],
      ["help", "평소 건강관리 시 필요한 도움"],
      ["signals", "건강 이상 시 나타나는 신호"],
      ["avoid", "교육활동 중 피해야 하는 상황"],
      ["medical", "전문 의료지원 또는 별도 지원이 필요한 사항"],
    ],
  },
  {
    key: "medication",
    title: "복용 약물 관련 주의사항",
    fields: [["medication", "교육시간 중 고려해야 하는 약물 복용 관련 사항"]],
  },
  {
    key: "allergy",
    title: "알레르기 및 음식 섭취",
    fields: [
      ["allergy", "알레르기"],
      ["food", "음식 섭취 시 주의사항"],
    ],
  },
  {
    key: "emergency",
    title: "응급상황 지원",
    fields: [
      ["seizure", "발작 등 응급상황 관련 주의사항"],
      ["response", "응급상황 발생 시 확인해야 할 사항"],
      ["contact", "비상연락 대상"],
    ],
  },
  { key: "daily", title: "일상생활 및 지원 필요도", fields: [] },
  { key: "communication", title: "의사소통 능력", fields: [] },
  { key: "learning", title: "기초학습 및 교육 참여 능력", fields: [] },
  {
    key: "counseling",
    title: "가족관계 및 사회적 지지체계",
    fields: [
      ["household", "현재 함께 생활하는 사람"],
      [
        "residence",
        "거주 형태",
        [
          "혼자 거주",
          "가족과 함께 거주",
          "공동생활가정",
          "장애인 거주시설",
          "지원주택",
          "기타",
          "응답하지 않음",
        ],
      ],
      ["helper", "주로 도움을 주는 사람"],
      ["supportDaily", "일상생활 지원 여부", yesNo],
      ["decision", "중요한 결정을 할 때 상의하는 사람"],
      ["cooperation", "가족 또는 지원인과 연락하고 협력하는 방법"],
      ["future", "앞으로 필요하다고 생각하는 지원"],
    ],
  },
  { key: "emotional", title: "정서 및 사회적 관계", fields: [] },
  { key: "emotionalDeep", title: "민감한 경험 심층상담", fields: [] },
  { key: "mobility", title: "이동 및 교육환경", fields: [] },
];
const answerChoices = ["예", "아니요", ...unknownAnswers];
const frequencies = [
  "매일",
  "매주",
  "매월",
  "가끔",
  "거의 없음",
  ...unknownAnswers,
];
const speakers = [
  "학습자 본인 진술",
  "가족 진술",
  "직원 관찰",
  ...unknownAnswers,
];
const familyFields: Field[] = [
  [
    "relation",
    "학습자와 어떤 사이인가요?",
    [...relationTypes, ...unknownAnswers],
  ],
  ["name", "어떻게 부르면 될까요? (필요한 경우)"],
  [
    "generation",
    "어느 세대인가요? (관계와 다를 때 확인)",
    [...generations, ...unknownAnswers],
  ],
  [
    "symbol",
    "관계도에 어떤 기호로 표시할까요?",
    ["네모", "원", "마름모", ...unknownAnswers],
  ],
  ["life", "지금 살아 계신가요?", ["생존", "사망", ...unknownAnswers]],
  [
    "marital",
    "확인된 혼인 상태가 있나요?",
    ["결혼", "이혼", "재혼", "사별", ...unknownAnswers],
  ],
  ["live", "지금 함께 살고 있나요?", answerChoices],
  ["frequency", "얼마나 자주 연락하나요?", frequencies],
  ["reachable", "연락할 수 있나요?", answerChoices],
  [
    "bond",
    "학습자는 이 관계를 어떻게 느끼나요?",
    [...bonds, ...unknownAnswers],
  ],
  ["supporting", "일상생활을 도와주시나요?", answerChoices],
  ["role", "어떤 일을 도와주시나요?"],
  ["primary", "주로 도와주시는 분인가요?", answerChoices],
  ["difficulty", "이 관계에서 힘든 점이 있나요? (필요한 경우)"],
  ["source", "누가 알려주셨나요?", speakers],
  ["note", "추가 설명 (필요한 경우)"],
];
const supportFields: Field[] = [
  [
    "kind",
    "어떤 도움을 주는 곳이나 사람인가요?",
    [...sources, ...unknownAnswers],
  ],
  ["name", "기관 또는 지원인 이름"],
  ["using", "지금 이용하거나 도움을 받고 있나요?", answerChoices],
  ["purpose", "어떤 이유로 이용하나요?"],
  ["help", "어떤 도움을 받나요?"],
  ["frequency", "이용하거나 연락하는 빈도는 어떤가요?", frequencies],
  [
    "benefit",
    "실제로 얼마나 도움이 되나요?",
    ["많이 도움", "조금 도움", "도움이 적음", "도움 없음", ...unknownAnswers],
  ],
  [
    "bond",
    "기관 또는 지원인과의 관계는 어떤가요?",
    [...bonds, ...unknownAnswers],
  ],
  ["difficulty", "도움을 받을 때 어려운 점이 있나요? (필요한 경우)"],
  ["referral", "앞으로 추가 지원이나 기관 연결이 필요한가요?", answerChoices],
  ["source", "누가 알려주셨나요?", speakers],
  ["note", "추가 설명 (필요한 경우)"],
];
const str = (v: Values, k: string) =>
  typeof v[k] === "string" ? (v[k] as string) : "";
const rows = (v: Values, k: string) =>
  Array.isArray(v[k]) ? (v[k] as Entry[]) : [];
function Fields({
  fields,
  values,
  set,
  prefix,
}: {
  fields: Field[];
  values: Values;
  set: (key: string, value: string) => void;
  prefix?: string;
}) {
  return (
    <div className="deep-fields">
      {fields.map(([key, label, options]) => (
        <label key={key}>
          {prefix && prefix + " · "}
          {label}
          {options ? (
            <select
              value={str(values, key)}
              onChange={(e) => set(key, e.target.value)}
            >
              <option value="">선택 안 함</option>
              {str(values, key) && !options.includes(str(values, key)) && (
                <option>{str(values, key)}</option>
              )}
              {options.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          ) : (
            <textarea
              rows={2}
              maxLength={prefix ? 500 : 2000}
              value={str(values, key)}
              onChange={(e) => set(key, e.target.value)}
            />
          )}
        </label>
      ))}
    </div>
  );
}
function Diagram({
  title,
  people,
  edges,
  radial = false,
  savedPositions = [],
}: {
  title: string;
  people: Entry[];
  edges: Entry[];
  radial?: boolean;
  savedPositions?: Entry[];
}) {
  const { nodes, positions, width, height } = networkLayout(people, radial);
  for (const saved of savedPositions) {
    if (
      positions[saved.id] &&
      Number.isFinite(Number(saved.x)) &&
      Number.isFinite(Number(saved.y))
    ) {
      positions[saved.id] = { x: Number(saved.x), y: Number(saved.y) };
    }
  }
  const household = people.filter(
    (person) => person.live === "예" && person.life !== "사망",
  );

  return (
    <section className="assessment-diagram">
      <h4>{title}</h4>
      {people.length === 0 ? (
        <p>추가된 구성원이 없습니다.</p>
      ) : (
        <>
          <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
            {!radial &&
              (household.length ? [nodes[0], ...household] : []).map(
                (person) => {
                  const point = positions[person.id];
                  return (
                    <rect
                      key={person.id}
                      x={point.x - 68}
                      y={point.y - 35}
                      width="136"
                      height="88"
                      rx="12"
                      fill="#e3f2ee"
                      stroke="#33816f"
                      strokeDasharray="5 3"
                    />
                  );
                },
              )}
            {edges.map((edge, i) => {
              const a = positions[edge.from],
                b = positions[edge.to];
              if (!a || !b) return null;
              return (
                <line
                  key={i}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={
                    edge.label === "갈등 또는 어려움이 있는 관계"
                      ? "#a04839"
                      : "#477a6a"
                  }
                  strokeWidth={edge.kind === "partner" ? "4" : "2"}
                  strokeDasharray={
                    edge.kind === "planned" ||
                    edge.kind === "emotional" ||
                    edge.label === "관계 미확인"
                      ? "5 4"
                      : edge.label === "제한적인 지원관계" ||
                          edge.label === "향후 연계가 필요한 관계"
                        ? "6 4"
                        : undefined
                  }
                />
              );
            })}
            {nodes.map((node) => {
              const p = positions[node.id];
              return (
                <g key={node.id}>
                  {!radial && node.id !== "learner" ? (
                    <g stroke="#517f70" fill="white">
                      {node.symbol === "네모" ? (
                        <rect
                          x={p.x - 13}
                          y={p.y - 23}
                          width="26"
                          height="26"
                        />
                      ) : node.symbol === "원" ? (
                        <circle cx={p.x} cy={p.y - 10} r="13" />
                      ) : (
                        <polygon
                          points={`${p.x},${p.y - 27} ${p.x + 17},${p.y - 10} ${p.x},${p.y + 7} ${p.x - 17},${p.y - 10}`}
                        />
                      )}
                      {node.life === "사망" && (
                        <path
                          d={`M${p.x - 12},${p.y - 22} L${p.x + 12},${p.y + 2} M${p.x + 12},${p.y - 22} L${p.x - 12},${p.y + 2}`}
                          stroke="#852c26"
                        />
                      )}
                    </g>
                  ) : (
                    <rect
                      x={p.x - 64}
                      y={p.y - 24}
                      width="128"
                      height="48"
                      rx="8"
                      fill={node.id === "learner" ? "#d6f3e8" : "#f2f7f5"}
                      stroke="#517f70"
                    />
                  )}
                  <text
                    x={p.x}
                    y={p.y + (!radial && node.id !== "learner" ? 23 : -2)}
                    textAnchor="middle"
                    fontSize="14"
                  >
                    {(
                      node.name ||
                      node.relation ||
                      node.kind ||
                      "미입력"
                    ).slice(0, 11)}
                  </text>
                  <text
                    x={p.x}
                    y={p.y + (!radial && node.id !== "learner" ? 40 : 15)}
                    textAnchor="middle"
                    fontSize="12"
                  >
                    {[
                      node.relation || node.kind,
                      node.live === "예" ? "동거" : "",
                      node.life === "사망" ? "사망" : "",
                      radial && node.using === "예" ? "이용 중" : "",
                      radial && node.using !== "예" && node.referral === "예"
                        ? "향후 연계"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")
                      .slice(0, 17)}
                  </text>
                </g>
              );
            })}
          </svg>
          <p>
            {radial
              ? "점선은 향후 연계 또는 관계 미확인을 나타냅니다."
              : "기호 위 ×는 사망, 초록 점선 영역은 동거, 굵은 선은 혼인, 점선은 정서적 관계를 나타냅니다."}
          </p>
          {!radial && networkIssues(people).length > 0 && (
            <p>
              추가 확인 필요 ·{" "}
              {networkIssues(people)
                .map((person) => person.name || person.relation || "구성원")
                .join(", ")}
            </p>
          )}
          <ul>
            {people.map((node) => (
              <li key={node.id}>
                {[
                  node.name,
                  node.relation || node.kind,
                  node.live ? "동거 " + node.live : "",
                  node.primary === "예" ? "주요 지원인" : "",
                  node.bond,
                  node.note,
                ]
                  .filter(Boolean)
                  .join(" · ") || "미입력"}
              </li>
            ))}
          </ul>
          {edges.some((edge) => edge.label) && (
            <ul>
              {edges
                .filter((edge) => edge.label)
                .map((edge, i) => {
                  const titleOf = (id: string) => {
                    const n = nodes.find((x) => x.id === id);
                    return n?.name || n?.relation || n?.kind || "구성원";
                  };
                  return (
                    <li key={i}>
                      {titleOf(edge.from)} ↔ {titleOf(edge.to)} · {edge.label}
                    </li>
                  );
                })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
function Diagrams({
  values,
  stored = false,
}: {
  values: Values;
  stored?: boolean;
}) {
  const family = rows(values, "family"),
    support = rows(values, "support");
  const links = rows(values, "links");
  const saved = stored ? rows(values, "generated") : [];
  const positions = stored ? rows(values, "positions") : [];
  return (
    <>
      <Diagram
        title="가족관계도"
        people={family}
        edges={[
          ...(saved.length
            ? saved.filter(
                (edge) => edge.kind !== "support" && edge.kind !== "planned",
              )
            : networkEdges(family)),
          ...links,
        ]}
        savedPositions={positions.filter((node) => node.diagram === "family")}
      />
      <Diagram
        title="생태도"
        radial
        people={support}
        edges={
          saved.length
            ? saved.filter(
                (edge) => edge.kind === "support" || edge.kind === "planned",
              )
            : networkEdges(support, true)
        }
        savedPositions={positions.filter((node) => node.diagram === "support")}
      />
    </>
  );
}
export function NetworkPreview() {
  return (
    <div className="counsel-network-example">
      <h3>가계도·생태도 미리보기</h3>
      <p>가상 사례의 질문 응답으로 생성한 관계도입니다.</p>
      <Diagrams
        values={{
          family: [
            {
              id: "sample-parent",
              name: "가상 보호자",
              relation: "부모",
              symbol: "원",
              life: "생존",
              live: "예",
              supporting: "예",
            },
            {
              id: "sample-sibling",
              name: "가상 형제",
              relation: "형제·자매",
              symbol: "네모",
              life: "생존",
              live: "아니요",
            },
          ],
          support: [
            {
              id: "sample-center",
              kind: "장애인복지관",
              using: "예",
              bond: "미확인",
            },
            {
              id: "sample-next",
              kind: "주간활동서비스기관",
              using: "아니요",
              referral: "예",
            },
          ],
        }}
      />
    </div>
  );
}

function Network({
  values,
  contacts,
  supportContacts,
  set,
}: {
  values: Values;
  contacts: Entry[];
  supportContacts: Entry[];
  set: (key: string, value: string | Entry[]) => void;
}) {
  const family = rows(values, "family"),
    support = rows(values, "support"),
    links = rows(values, "links");
  const members = [{ id: "learner", name: "학습자", relation: "" }, ...family];
  function add(key: string, entry: Entry = {}) {
    const items = rows(values, key);
    if (items.length < 40)
      set(key, [...items, { id: crypto.randomUUID(), ...entry }]);
  }
  function update(key: string, index: number, field: string, value: string) {
    set(
      key,
      rows(values, key).map((r, i) => {
        if (i !== index) return r;
        const next = { ...r, [field]: value };
        if (next.life === "사망")
          for (const k of [
            "live",
            "supporting",
            "primary",
            "frequency",
            "reachable",
            "role",
          ])
            delete next[k];
        if (field === "supporting" && value !== "예") {
          delete next.role;
          delete next.primary;
        }
        return next;
      }),
    );
  }
  function moveFields(key: string, index: number, row: Entry) {
    return (
      <details>
        <summary>관계도에서 위치 조정</summary>
        <div className="deep-fields">
          {(["dx", "dy"] as const).map((axis, i) => (
            <label key={axis}>
              {i ? "위·아래 이동" : "왼쪽·오른쪽 이동"}
              <input
                type="range"
                min={-240}
                max={240}
                step={12}
                value={row[axis] || 0}
                onChange={(e) => update(key, index, axis, e.target.value)}
              />
            </label>
          ))}
        </div>
      </details>
    );
  }
  function resetLayout() {
    for (const key of ["family", "support"])
      set(
        key,
        rows(values, key).map((row) => {
          const next = { ...row };
          delete next.dx;
          delete next.dy;
          return next;
        }),
      );
  }
  function remove(key: string, index: number) {
    const items = rows(values, key);
    if (key === "family")
      set(
        "links",
        links.filter(
          (l) => l.from !== items[index].id && l.to !== items[index].id,
        ),
      );
    set(
      key,
      items
        .filter((_, i) => i !== index)
        .map((row) => {
          const next = { ...row };
          if (key === "family")
            for (const field of ["parentId", "secondParentId", "partnerId"])
              if (next[field] === items[index].id) delete next[field];
          return next;
        }),
    );
  }
  return (
    <>
      <p>
        필요한 질문만 답해 주세요. 예를 들어 형제가 두 명이면 각각 추가합니다.
        이름 대신 관계명으로 기록할 수 있습니다.
      </p>
      <details open>
        <summary>가족 구성원 질문</summary>
        {contacts.map((c, i) => (
          <button
            type="button"
            key={i}
            disabled={family.length >= 40}
            onClick={() => add("family", c)}
          >
            비상연락망에서 {c.name || c.relation || "연락인"} 불러오기
          </button>
        ))}
        {family.map((r, i) => (
          <fieldset key={r.id}>
            <legend>가족 구성원 {i + 1}</legend>
            <Fields
              fields={familyFields.filter(
                ([key]) =>
                  !(
                    r.life === "사망" &&
                    [
                      "live",
                      "supporting",
                      "primary",
                      "frequency",
                      "reachable",
                      "role",
                    ].includes(key)
                  ) &&
                  !(
                    ["role", "primary"].includes(key) &&
                    r.supporting !== "예" &&
                    !r[key]
                  ),
              )}
              values={r}
              prefix={"구성원 " + (i + 1)}
              set={(k, v) => update("family", i, k, v)}
            />
            <details>
              <summary>확인된 가족 연결 (선택)</summary>
              <p>
                예를 들어 조부모가 어느 분의 부모인지 확인한 경우에만
                선택하세요. 부모 두 분이 입력되어 있어도 혼인은 자동으로
                연결되지 않습니다.
              </p>
              <div className="deep-fields">
                {(["parentId", "secondParentId", "partnerId"] as const)
                  .filter(
                    (key) =>
                      key !== "partnerId" ||
                      (r.marital && !unknownAnswers.includes(r.marital)),
                  )
                  .map((key) => (
                    <label key={key}>
                      {key === "parentId"
                        ? "이 구성원의 부모"
                        : key === "secondParentId"
                          ? "이 구성원의 다른 부모"
                          : "확인된 혼인 관계 상대"}
                      <select
                        value={r[key] || ""}
                        onChange={(e) =>
                          update("family", i, key, e.target.value)
                        }
                      >
                        <option value="">선택하지 않음</option>
                        {members
                          .filter((member) => member.id !== r.id)
                          .map((member, index) => (
                            <option key={member.id} value={member.id}>
                              {member.name || member.relation || "구성원"}{" "}
                              {member.id !== "learner" && `(${index})`}
                            </option>
                          ))}
                      </select>
                    </label>
                  ))}
              </div>
            </details>
            {moveFields("family", i, r)}
            <button type="button" onClick={() => remove("family", i)}>
              이 구성원 제거
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          disabled={family.length >= 40}
          onClick={() => add("family")}
        >
          가족 구성원 추가
        </button>
        <label>
          추가할 가족 구성원
          <select
            value=""
            disabled={family.length >= 40}
            onChange={(e) => {
              if (e.target.value) add("family", { relation: e.target.value });
            }}
          >
            <option value="">관계를 선택해 추가</option>
            {relationTypes.map((relation) => (
              <option key={relation}>{relation}</option>
            ))}
          </select>
        </label>
      </details>
      <details>
        <summary>이전 또는 추가 관계선 수정 (선택)</summary>
        {links.map((l, i) => (
          <fieldset key={i}>
            <legend>관계선 {i + 1}</legend>
            <div className="deep-fields">
              {["from", "to"].map((key, j) => (
                <label key={key}>
                  {j ? "연결 대상" : "연결 시작"}
                  <select
                    value={l[key]}
                    onChange={(e) => update("links", i, key, e.target.value)}
                  >
                    {members.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name || r.relation || "이름 미입력"}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                관계 설명
                <input
                  maxLength={500}
                  value={l.label || ""}
                  onChange={(e) => update("links", i, "label", e.target.value)}
                />
              </label>
            </div>
            <button type="button" onClick={() => remove("links", i)}>
              관계선 제거
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          disabled={!family.length || links.length >= 40}
          onClick={() =>
            set("links", [
              ...links,
              { from: "learner", to: family[0].id, label: "" },
            ])
          }
        >
          관계선 추가
        </button>
      </details>
      <details>
        <summary>외부 지지체계 질문</summary>
        <p>연락 횟수와 실제 도움의 정도를 따로 확인하세요.</p>
        {supportContacts.map((contact, i) => (
          <button
            type="button"
            key={i}
            disabled={support.length >= 40}
            onClick={() => add("support", contact)}
          >
            등록원서의 {contact.name || "활동지원사"} 불러오기
          </button>
        ))}
        <label>
          추가할 지지체계
          <select
            value=""
            disabled={support.length >= 40}
            onChange={(e) => {
              if (e.target.value) add("support", { kind: e.target.value });
            }}
          >
            <option value="">종류를 선택해 추가</option>
            {sources.map((source) => (
              <option key={source}>{source}</option>
            ))}
          </select>
        </label>
        {support.map((r, i) => (
          <fieldset key={r.id}>
            <legend>지지체계 {i + 1}</legend>
            <Fields
              fields={supportFields}
              values={r}
              prefix={"지지체계 " + (i + 1)}
              set={(k, v) => update("support", i, k, v)}
            />
            {moveFields("support", i, r)}
            <button type="button" onClick={() => remove("support", i)}>
              이 지지체계 제거
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          disabled={support.length >= 40}
          onClick={() => add("support")}
        >
          지지체계 추가
        </button>
      </details>
      <label>
        자동 재배치 시 위치 조정을 유지할까요?
        <select
          value={str(values, "layout") || "유지"}
          onChange={(e) => set("layout", e.target.value)}
        >
          <option>유지</option>
          <option>초기화</option>
        </select>
      </label>
      <button
        type="button"
        onClick={() => {
          if (str(values, "layout") === "초기화") resetLayout();
        }}
      >
        전체 관계도 자동 재배치
      </button>
      <Diagrams values={values} />
    </>
  );
}
const preview: Assessment = {
  revision: 0,
  allowed: groups.map((g) => g.key),
  sections: {},
  canEdit: true,
  canPrint: false,
  contacts: [],
};
export function DeepAssessment({
  scope,
  id,
  active,
  initialSection = "disability",
}: {
  scope?: Scope;
  id?: string;
  active: () => boolean;
  initialSection?: "disability" | "daily" | "emotional" | "counseling";
}) {
  const [assessment, setAssessment] = useState<Assessment | undefined>(
    scope ? undefined : preview,
  );
  const [section, select] = useState<string>(initialSection);
  const [values, write] = useState<Record<string, Values>>({});
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, announce] = useState("");
  const [print, setPrint] = useState<Assessment>();
  const [historicalNetwork, showHistoricalNetwork] = useState<Values>();
  const pending = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function available() {
    return mounted.current && active();
  }
  async function run(action: string, data: Record<string, unknown> = {}) {
    if (!scope || !id || pending.current) return;
    pending.current = true;
    setBusy(true);
    fail("");
    announce("");
    try {
      const response = await scope.client.rpc("portal_counseling_deep_manage", {
        p_project: scope.projectId,
        p_id: id,
        p_action: action,
        p_data: data,
      });
      if (!available()) return;
      if (response.error)
        throw Error(
          response.error.code === "42501"
            ? "심층사정 권한과 해당 항목의 동의를 확인해 주세요."
            : response.error.code === "P0001"
              ? response.error.message
              : "요청을 처리하지 못했습니다.",
        );
      const result = response.data as Assessment;
      if (action === "print") setPrint(result);
      else if (action === "network_version")
        showHistoricalNetwork(result.networkVersion);
      else {
        setAssessment(result);
        write((old) =>
          action === "save"
            ? { ...old, [section]: result.sections[section] ?? {} }
            : result.sections,
        );
        if (action === "save") announce("이 영역을 저장했습니다.");
      }
    } catch (e) {
      if (available()) fail((e as Error).message);
    } finally {
      pending.current = false;
      if (available()) setBusy(false);
    }
  }
  useEffect(() => {
    if (scope) void run("open");
  }, []);
  useEffect(() => {
    if (!print) return;
    const close = () => setPrint(undefined);
    window.addEventListener("afterprint", close, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", close);
  }, [print]);
  const group = groups.find((g) => g.key === section)!;
  const current = values[section] ?? {};
  const allowed = assessment?.allowed.includes(section);
  function set(key: string, value: string | Entry[]) {
    write((old) => {
      const next: Values = { ...old[section], [key]: value };
      if (section === "onset" && key === "type" && value !== "후천적")
        for (const [k] of acquired) delete next[k];
      return { ...old, [section]: next };
    });
  }
  function saveSection(approve = false) {
    if (!assessment) return;
    const editable = { ...current };
    delete editable.approvedAt;
    delete editable.approvedBy;
    const enriched =
      section === "counseling"
        ? {
            ...editable,
            generated: [
              ...networkEdges(rows(current, "family")),
              ...networkEdges(rows(current, "support"), true),
            ],
            positions: [false, true].flatMap((radial) => {
              const layout = networkLayout(
                rows(current, radial ? "support" : "family"),
                radial,
              );
              return Object.entries(layout.positions).map(([id, point]) => ({
                id,
                diagram: radial ? "support" : "family",
                x: String(Math.round(point.x)),
                y: String(Math.round(point.y)),
              }));
            }),
          }
        : current;
    void run("save", {
      revision: assessment.revision,
      section,
      values: enriched,
      approve,
    });
  }
  return (
    <section className="deep-assessment">
      <h3>심층사정 · 직원 전용</h3>
      {!scope && (
        <p>로컬 화면 확인용입니다. 실제 개인정보를 입력하지 마세요.</p>
      )}
      <p>
        상담에 필요한 정보만 기록하세요. 진단이나 처치를 결정하지 않고, 본인이나
        의료진에게 확인한 지원방법을 적어 주세요.
      </p>
      <p role="status">{busy ? "처리 중…" : error || status}</p>
      {assessment && (
        <>
          <nav className="wait-tools" aria-label="심층사정 영역">
            {groups.map((g) => (
              <button
                key={g.key}
                aria-pressed={section === g.key}
                onClick={() => select(g.key)}
              >
                {g.title}
                {!assessment.allowed.includes(g.key) ? " · 동의 확인 필요" : ""}
              </button>
            ))}
          </nav>
          <h4>{group.title}</h4>
          {!allowed ? (
            <p>이 범위에 대한 유효한 동의가 확인되면 입력할 수 있습니다.</p>
          ) : (
            <fieldset disabled={busy || !assessment.canEdit}>
              {["emotional", "emotionalDeep", "mobility"].includes(section) ? (
                <EnvironmentAssessment
                  section={section}
                  values={current}
                  set={set}
                  reference={assessment.mobilityReference}
                />
              ) : ["daily", "communication", "learning"].includes(section) ? (
                <ParticipationAssessment
                  section={section}
                  values={current}
                  set={set}
                />
              ) : (
                <Fields fields={group.fields} values={current} set={set} />
              )}
              {section === "daily" && str(current, "dailySupport") && (
                <p>기존 일상생활 지원 기록 · {str(current, "dailySupport")}</p>
              )}
              {section === "disability" && (
                <fieldset>
                  <legend>현재 사용 중인 보조기기</legend>
                  <div className="deep-fields">
                    {equipment.map((item) => (
                      <label key={item}>
                        <span>
                          <input
                            type="checkbox"
                            checked={str(current, "equipment")
                              .split("|")
                              .includes(item)}
                            onChange={(e) => {
                              const old = str(current, "equipment")
                                .split("|")
                                .filter(Boolean);
                              set(
                                "equipment",
                                (e.target.checked
                                  ? item === "사용하지 않음"
                                    ? [item]
                                    : [
                                        ...old.filter(
                                          (x) => x !== "사용하지 않음",
                                        ),
                                        item,
                                      ]
                                  : old.filter((x) => x !== item)
                                ).join("|"),
                              );
                            }}
                          />
                          {item}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {section === "onset" && str(current, "type") === "후천적" && (
                <details open>
                  <summary>후천적 장애 추가 질문 (선택)</summary>
                  <Fields fields={acquired} values={current} set={set} />
                </details>
              )}
              {section === "counseling" && (
                <Network
                  values={current}
                  contacts={assessment.contacts}
                  supportContacts={assessment.supportContacts ?? []}
                  set={set}
                />
              )}
              <button
                type="button"
                disabled={!scope}
                onClick={() => saveSection()}
              >
                이 영역 저장
              </button>
              {section === "counseling" && (
                <>
                  <button
                    type="button"
                    disabled={!scope}
                    onClick={() => saveSection(true)}
                  >
                    학습자와 확인한 관계도 승인
                  </button>
                  <p>
                    저장된 상태 ·{" "}
                    {str(assessment.sections.counseling ?? {}, "approvedAt")
                      ? "승인 완료"
                      : "검토 전"}
                  </p>
                  {assessment.networkHistory?.length ? (
                    <details>
                      <summary>관계도 수정 이력</summary>
                      <ul>
                        {assessment.networkHistory.map((entry) => (
                          <li key={entry.id}>
                            {new Date(entry.at).toLocaleString("ko-KR")} ·{" "}
                            {entry.status}{" "}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void run("network_version", {
                                  versionId: entry.id,
                                })
                              }
                            >
                              이전 관계도 보기
                            </button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </>
              )}
            </fieldset>
          )}
          {section === "counseling" && allowed && historicalNetwork && (
            <section aria-label="이전 관계도">
              <h4>이전에 저장한 관계도</h4>
              <button
                type="button"
                onClick={() => showHistoricalNetwork(undefined)}
              >
                이전 관계도 닫기
              </button>
              <Diagrams values={historicalNetwork} stored />
            </section>
          )}
          {section === "counseling" && allowed && assessment.canPrint && (
            <button disabled={busy} onClick={() => void run("print")}>
              저장된 관계도 A4 PDF 출력
            </button>
          )}
        </>
      )}
      {print &&
        createPortal(
          <div className="deep-print">
            <h2>화순장애인평생교육원 · 가족관계도 및 생태도</h2>
            <p>
              학습자 {print.name} · 상담일 {print.date || "미입력"} · 상담
              담당자 {print.staff} · 출력일{" "}
              {new Date().toLocaleDateString("ko-KR", {
                timeZone: "Asia/Seoul",
              })}
            </p>
            <Diagrams values={print.sections.counseling ?? {}} stored />
          </div>,
          document.body,
        )}
    </section>
  );
}

export function DeepAssessmentPrint({
  sections,
}: {
  sections: Record<string, unknown>;
}) {
  return (
    <>
      {groups
        .filter((g) => sections[g.key])
        .map((group) => {
          const values = sections[group.key] as Values;
          if (group.key === "counseling")
            return (
              <section key={group.key}>
                <h3>{group.title}</h3>
                <dl>
                  {group.fields.map(
                    ([key, label]) =>
                      str(values, key) && (
                        <div key={key}>
                          <dt>{label}</dt>
                          <dd>{str(values, key)}</dd>
                        </div>
                      ),
                  )}
                </dl>
                {(["family", "support"] as const).map((key) => (
                  <div key={key}>
                    {rows(values, key).map((record, i) => (
                      <section key={record.id}>
                        <h4>
                          {key === "family" ? "가족 구성원" : "지지체계"}{" "}
                          {i + 1}
                        </h4>
                        <dl>
                          {(key === "family"
                            ? familyFields
                            : supportFields
                          ).map(
                            ([field, label]) =>
                              record[field] && (
                                <div key={field}>
                                  <dt>{label}</dt>
                                  <dd>{record[field]}</dd>
                                </div>
                              ),
                          )}
                        </dl>
                      </section>
                    ))}
                  </div>
                ))}
                <Diagrams values={values} />
              </section>
            );
          const items = ["daily", "communication", "learning"].includes(
            group.key,
          )
            ? participationPrintEntries(group.key, values)
            : ["emotional", "emotionalDeep", "mobility"].includes(group.key)
              ? environmentPrintEntries(group.key, values)
              : [
                  ...group.fields,
                  ...(group.key === "onset"
                    ? acquired
                    : group.key === "disability"
                      ? [["equipment", "현재 사용하는 보조기기"] as Field]
                      : []),
                ].flatMap(([key, label]) =>
                  str(values, key)
                    ? [[label, str(values, key).replaceAll("|", ", ")]]
                    : [],
                );
          return (
            <section key={group.key}>
              <h3>{group.title}</h3>
              <dl>
                {items.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd className="outcome-text">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          );
        })}
    </>
  );
}
