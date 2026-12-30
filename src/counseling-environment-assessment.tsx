type Values = Record<string, string | Record<string, string>[]>;
type Update = (key: string, value: string) => void;
type Field = [key: string, question: string, options?: string[]];
const read = (values: Values, key: string) =>
  typeof values[key] === "string" ? (values[key] as string) : "";
const skip = ["응답하지 않음", "미확인", "해당 없음"];
const answer = ["예", "아니요", "상황에 따라 달라요"];
const social: Field[] = [
  ["social", "다른 사람들과 어울리는 것을 좋아하시나요?", answer],
  [
    "alone",
    "혼자 하는 활동과 함께 하는 활동 중 무엇이 편하세요?",
    ["혼자 하는 활동", "함께 하는 활동", "둘 다 편해요", "상황에 따라 달라요"],
  ],
  ["newPeople", "새로운 사람을 만날 때 어떤 기분이 드나요?"],
  ["friends", "친구를 사귀고 싶은 마음이 있나요?", answer],
  ["socialDifficulty", "사람들과 지내면서 어려운 점이 있나요?"],
];
const feelings: Field[] = [
  ["enjoy", "어떤 활동을 하면 기분이 좋아지나요?"],
  ["express", "속상하거나 화가 날 때 어떻게 표현하시나요?"],
  ["lowMood", "기분이 좋지 않을 때 어떤 도움이 필요하세요?"],
  ["anxiety", "불안하거나 긴장될 때 무엇이 도움이 되나요?"],
  ["aloneRest", "혼자 쉬고 싶은 때가 있나요?"],
];
const adaptation: Field[] = [
  ["newPlace", "새로운 장소에 익숙해지는 데 시간이 필요한가요?", answer],
  ["change", "일정이나 활동 순서가 바뀌면 어떤 점이 어려우세요?"],
  ["stimuli", "큰 소리, 밝은 빛, 냄새 중 불편한 것이 있나요?"],
  ["crowds", "사람이 많은 곳에서 어떤 점이 어려우세요?"],
  ["stress", "어떤 활동이나 상황이 힘들게 느껴지나요?"],
];
const calming: Field[] = [
  ["calmActivity", "마음이 편해지는 활동"],
  ["calmPlace", "편안하게 느끼는 장소"],
  ["trusted", "신뢰하는 사람"],
  ["helpfulWords", "도움이 되는 말이나 행동"],
  ["rest", "편하게 쉴 수 있는 방법"],
  ["avoid", "힘들 때 피해야 할 대응방법"],
];
const observation: Field[] = [
  ["observedAdaptation", "새로운 환경에 대한 적응"],
  ["observedInteraction", "타인과의 상호작용"],
  ["observedEmotion", "감정 표현 및 조절"],
  ["observedConflict", "갈등 상황에서의 대처"],
  ["observedHelp", "도움 요청 및 지원 수용"],
  ["observedStress", "스트레스 상황"],
  ["observedCalm", "정서적 안정에 도움이 되는 지원"],
  ["followup", "추가 상담 필요 여부", answer],
];
const deeper: Field[] = [
  ["lifeChanges", "최근 생활의 변화"],
  ["loss", "상실 및 사별 경험"],
  ["isolation", "사회적 고립"],
  ["relationships", "대인관계의 어려움"],
  ["distress", "심리적 어려움"],
  ["past", "과거의 힘들었던 경험이나 트라우마"],
  ["currentSupport", "현재 이용 중인 심리상담 또는 외부 지원"],
  ["referral", "추가적인 전문기관 연계 필요성"],
];
const travel: Field[] = [
  ["minutes", "교육원까지 걸리는 시간"],
  ["independent", "혼자 통학할 수 있나요?", answer],
  ["companion", "누구와 함께 오나요?", ["혼자", "가족", "활동지원사", "기타"]],
  ["booking", "교통수단 예약에 도움이 필요한가요?", answer],
  ["travelHelp", "이동 중 필요한 지원"],
  ["onSiteHelp", "교육원 안에서 이동할 때 필요한 지원"],
];
const attendance: Field[] = [
  ["available", "실제로 참여할 수 있는 요일 및 시간"],
  ["unavailable", "참여하기 어려운 요일 및 시간"],
  ["reason", "참여하기 어려운 이유 (선택)"],
  ["supporterHours", "활동지원사가 도울 수 있는 시간"],
  ["healthBreak", "건강상 필요한 휴식시간"],
  ["frequency", "희망 수업 횟수"],
];
const transit = [
  "도보",
  "자가운전",
  "가족 차량",
  "활동지원사 차량",
  "장애인 콜택시",
  "대중교통",
  "바우처 택시",
  "기타",
];
const facilities = [
  "휠체어 접근 공간",
  "이동하기 편한 좌석 배치",
  "가까운 화장실 이용",
  "보조기기 사용 공간",
  "조용한 환경",
  "충분한 휴식시간",
  "활동 중 개별적인 안내",
  "기타",
];
export type MobilityReference = {
  waitlistSlots?: string;
  registrationSlots?: string;
  visit?: string;
  frequency?: string;
  accompaniment?: string[];
  supportTimes?: string[];
};

function Inputs({
  fields,
  values,
  set,
}: {
  fields: Field[];
  values: Values;
  set: Update;
}) {
  return (
    <div className="deep-fields">
      {fields.map(([key, label, options]) => (
        <div key={key}>
          <label>
            {label}
            {options ? (
              <select
                value={read(values, key)}
                onChange={(e) => set(key, e.target.value)}
              >
                <option value="">선택 안 함</option>
                {[...options, ...skip].map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
            ) : (
              <textarea
                rows={2}
                maxLength={2000}
                value={read(values, key)}
                onChange={(e) => set(key, e.target.value)}
              />
            )}
          </label>
          {!options && (
            <div className="wait-actions">
              {skip.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={read(values, key) === option}
                  onClick={() => set(key, option)}
                >
                  {option}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
function Choices({
  name,
  label,
  options,
  values,
  set,
}: {
  name: string;
  label: string;
  options: string[];
  values: Values;
  set: Update;
}) {
  const selected = read(values, name).split("|").filter(Boolean);
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="deep-fields">
        {options.map((option, i) => (
          <label key={option}>
            <span>
              <input
                type="checkbox"
                checked={selected.includes(String(i))}
                onChange={(e) => {
                  set(
                    name,
                    (e.target.checked
                      ? [...selected, String(i)]
                      : selected.filter((x) => x !== String(i))
                    ).join("|"),
                  );
                  if (i === options.length - 1 && !e.target.checked)
                    set(name + "Other", "");
                }}
              />
              {option}
            </span>
          </label>
        ))}
      </div>
      {selected.includes(String(options.length - 1)) && (
        <Inputs
          fields={[[name + "Other", label + " · 기타"]]}
          values={values}
          set={set}
        />
      )}
    </fieldset>
  );
}

export function EnvironmentAssessment({
  section,
  values,
  set,
  reference,
}: {
  section: string;
  values: Values;
  set: Update;
  reference?: MobilityReference;
}) {
  if (section === "emotionalDeep")
    return (
      <>
        <p>
          학습자가 원할 때 필요한 내용만 기록하세요. 응답하지 않아도 상담을
          이어갈 수 있습니다.
        </p>
        <Inputs fields={deeper} values={values} set={set} />
      </>
    );
  if (section === "emotional")
    return (
      <>
        <details open>
          <summary>다른 사람과 지내기</summary>
          <Inputs fields={social} values={values} set={set} />
        </details>
        <details>
          <summary>기분과 감정 표현</summary>
          <Inputs fields={feelings} values={values} set={set} />
        </details>
        <details>
          <summary>새로운 환경에 적응하기</summary>
          <Inputs fields={adaptation} values={values} set={set} />
        </details>
        <details>
          <summary>안정과 휴식에 도움이 되는 것</summary>
          <Inputs fields={calming} values={values} set={set} />
        </details>
        <details>
          <summary>상담자 관찰 및 사정</summary>
          <p>학습자의 진술과 관찰한 사실, 상담자의 판단을 구분해 주세요.</p>
          <Inputs
            fields={[
              ["statement", "학습자 본인의 진술"],
              ["facts", "직접 관찰한 사실"],
              ["judgment", "상담자의 판단 및 지원 제안"],
              ...observation,
            ]}
            values={values}
            set={set}
          />
        </details>
      </>
    );
  return (
    <>
      <details open>
        <summary>기존 신청서·등록원서 참고</summary>
        <dl>
          {Object.entries({
            "대기 신청 희망 시간": reference?.waitlistSlots,
            "대기 신청 방문 지원": reference?.visit,
            "등록원서 희망 시간": reference?.registrationSlots,
            "등록원서 희망 수업 횟수": reference?.frequency,
            "등록원서 활동지원사 동행": reference?.accompaniment?.join(", "),
            "등록원서 활동지원사 지원 시간":
              reference?.supportTimes?.join(", "),
          }).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value?.split("|").join(", ") || "미기록"}</dd>
            </div>
          ))}
        </dl>
        <p>
          위 내용은 신청 당시 희망사항입니다. 실제로 가능한 시간은 아래에 확인해
          기록하세요.
        </p>
      </details>
      <details open>
        <summary>방문 방법과 통학 지원</summary>
        <Choices
          name="transit"
          label="교육원 방문 방법"
          options={transit}
          values={values}
          set={set}
        />
        <Inputs fields={travel} values={values} set={set} />
      </details>
      <details>
        <summary>교육환경 및 편의시설</summary>
        <Choices
          name="facilities"
          label="필요한 교육환경"
          options={facilities}
          values={values}
          set={set}
        />
      </details>
      <details>
        <summary>교육 참여 가능 시간</summary>
        <Inputs fields={attendance} values={values} set={set} />
      </details>
    </>
  );
}

export function environmentPrintEntries(
  section: string,
  values: Values,
): [string, string][] {
  const fields: Field[] =
    section === "emotional"
      ? [
          ...social,
          ...feelings,
          ...adaptation,
          ...calming,
          ["statement", "학습자 본인의 진술"],
          ["facts", "직접 관찰한 사실"],
          ["judgment", "상담자의 판단 및 지원 제안"],
          ...observation,
        ]
      : section === "emotionalDeep"
        ? deeper
        : [
            ["transit", "교육원 방문 방법"],
            ["transitOther", "기타 방문 방법"],
            ...travel,
            ["facilities", "필요한 교육환경"],
            ["facilitiesOther", "기타 교육환경"],
            ...attendance,
          ];
  return fields.flatMap(([key, label]) => {
    const value = read(values, key);
    const options =
      key === "transit" ? transit : key === "facilities" ? facilities : null;
    return value
      ? [
          [
            label,
            options
              ? value
                  .split("|")
                  .map((i) => options[Number(i)])
                  .filter(Boolean)
                  .join(", ")
              : value,
          ],
        ]
      : [];
  });
}
