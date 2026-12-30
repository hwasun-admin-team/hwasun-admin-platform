type Values = Record<string, string | Record<string, string>[]>;
type Update = (key: string, value: string) => void;
const dailyTasks = [
  "이동 및 보행",
  "계단 및 시설 이용",
  "식사 및 간식 섭취",
  "화장실 이용",
  "개인위생 관리",
  "옷차림 및 개인 물품 관리",
  "보조기기 사용",
  "시간 및 일정 확인",
  "금전 사용",
  "도움 요청하기",
  "위험상황 인식 및 대처",
  "교육활동 준비 및 정리",
];
const educationTasks = [
  [
    "읽기 능력",
    [
      "글자 알아보기",
      "자신의 이름 읽기",
      "단어 읽기",
      "짧은 문장 읽기",
      "읽은 내용 이해하기",
    ],
  ],
  [
    "쓰기 능력",
    [
      "자신의 이름 쓰기",
      "글자 따라 쓰기",
      "단어 쓰기",
      "문장 쓰기",
      "자신의 생각을 글로 표현하기",
    ],
  ],
  [
    "기초수리 능력",
    [
      "숫자 알아보기",
      "수 세기",
      "간단한 덧셈 및 뺄셈",
      "금액 이해하기",
      "시간 및 날짜 확인하기",
    ],
  ],
  [
    "디지털 활용 능력",
    [
      "스마트폰 기본 조작",
      "전화 및 문자 이용",
      "사진 및 영상 활용",
      "컴퓨터 기본 조작",
      "키보드 및 마우스 사용",
      "인터넷 활용",
    ],
  ],
  [
    "교육활동 참여 능력",
    [
      "설명 이해하기",
      "활동 순서 따라가기",
      "과제 시작하기",
      "활동에 집중하기",
      "활동 마무리하기",
      "새로운 활동에 참여하기",
      "다른 학습자와 함께 활동하기",
    ],
  ],
  [
    "신체활동 관련 능력",
    [
      "소근육 활동",
      "대근육 활동",
      "도구 사용",
      "손과 눈의 협응",
      "활동 지속 시 필요한 휴식 및 지원",
    ],
  ],
] as const;
const unassessed = ["현재 확인되지 않음", "응답하지 않음", "해당 없음"];
const dailyLevels = [
  "스스로 가능",
  "말이나 그림 등 안내가 있으면 가능",
  "부분적인 직접 지원 필요",
  "지속적인 직접 지원 필요",
  ...unassessed,
];
const learningLevels = [
  "스스로 가능",
  "안내를 받으면 가능",
  "직접적인 지원 필요",
  ...unassessed,
];
const methods = [
  "말로 표현",
  "글로 표현",
  "몸짓 및 표정",
  "그림 및 사진",
  "수어",
  "보완대체의사소통(AAC)",
  "의사소통 보조기기",
  "기타",
];
const instruction = [
  "짧고 간단한 설명",
  "반복 설명",
  "단계별 시범",
  "그림 및 사진 활용",
  "동영상 활용",
  "글로 작성된 안내",
  "충분한 응답 시간 제공",
  "개별적인 안내",
  "기타",
];
const get = (values: Values, k: string) =>
  typeof values[k] === "string" ? (values[k] as string) : "";

function Text({
  name,
  label,
  values,
  set,
}: {
  name: string;
  label: string;
  values: Values;
  set: Update;
}) {
  return (
    <label>
      {label}
      <textarea
        rows={2}
        maxLength={2000}
        value={get(values, name)}
        onChange={(e) => set(name, e.target.value)}
      />
    </label>
  );
}
function Task({
  id,
  title,
  daily,
  values,
  set,
}: {
  id: string;
  title: string;
  daily: boolean;
  values: Values;
  set: Update;
}) {
  const level = get(values, id + ".level");
  return (
    <details className="participation-task">
      <summary>
        {title}
        <span>{level || "미입력"}</span>
      </summary>
      <div className="deep-fields">
        <label>
          {title} 지원 필요도
          <select
            value={level}
            onChange={(e) => set(id + ".level", e.target.value)}
          >
            <option value="">선택 안 함</option>
            {(daily ? dailyLevels : learningLevels).map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        {daily && (
          <Text
            name={id + ".difficulty"}
            label="구체적인 어려움"
            values={values}
            set={set}
          />
        )}
        <Text
          name={id + ".support"}
          label={daily ? "효과적인 지원방법" : "적합한 교육 지원방법"}
          values={values}
          set={set}
        />
        <Text
          name={id + ".evidence"}
          label={daily ? "정보 제공자 또는 관찰 근거" : "관찰 근거"}
          values={values}
          set={set}
        />
      </div>
    </details>
  );
}
function Multi({
  id,
  title,
  options,
  values,
  set,
}: {
  id: string;
  title: string;
  options: string[];
  values: Values;
  set: Update;
}) {
  const selected = get(values, id).split("|").filter(Boolean);
  return (
    <fieldset>
      <legend>{title}</legend>
      <div className="deep-fields">
        {options.map((option, index) => (
          <label key={option}>
            <span>
              <input
                type="checkbox"
                checked={selected.includes(String(index))}
                onChange={(e) => {
                  const next = e.target.checked
                    ? [...selected, String(index)]
                    : selected.filter((x) => x !== String(index));
                  set(id, next.join("|"));
                  if (option === "기타" && !e.target.checked)
                    set(id + "Other", "");
                }}
              />
              {option}
            </span>
          </label>
        ))}
      </div>
      {selected.includes(String(options.length - 1)) && (
        <Text
          name={id + "Other"}
          label={title + " · 기타"}
          values={values}
          set={set}
        />
      )}
    </fieldset>
  );
}

export function ParticipationAssessment({
  section,
  values,
  set,
}: {
  section: string;
  values: Values;
  set: Update;
}) {
  if (section === "daily")
    return (
      <>
        <p>
          교육원 활동에서 확인한 지원 필요도와 효과적인 도움 방법을 기록해
          주세요.
        </p>
        {dailyTasks.map((title, index) => (
          <Task
            key={title}
            id={"d" + (index + 1)}
            title={title}
            daily
            values={values}
            set={set}
          />
        ))}
      </>
    );
  if (section === "communication")
    return (
      <>
        <Multi
          id="methods"
          title="의사소통 방법"
          options={methods}
          values={values}
          set={set}
        />
        <Multi
          id="instruction"
          title="효과적인 교육 안내방법"
          options={instruction}
          values={values}
          set={set}
        />
        <div className="deep-fields">
          {Object.entries({
            expression: "자신의 의사를 표현하는 방법",
            understanding: "다른 사람의 설명을 이해하는 정도",
            requests: "필요한 것을 요청하는 방법",
            discomfort: "불편함이나 통증을 표현하는 방법",
            feelings: "기쁨, 슬픔, 화 등의 감정을 표현하는 방법",
            support: "의사소통에 필요한 지원",
            preferred: "선호하는 설명 방식",
          }).map(([name, label]) => (
            <Text
              key={name}
              name={name}
              label={label}
              values={values}
              set={set}
            />
          ))}
        </div>
        <details>
          <summary>상담자 기록</summary>
          <div className="deep-fields">
            {Object.entries({
              strengths: "의사소통의 강점",
              staffSupport: "의사소통 지원 필요사항",
              staffInstruction: "학습자에게 적합한 설명방법",
              teacherNotes: "강사에게 전달할 주요 지원사항",
            }).map(([name, label]) => (
              <Text
                key={name}
                name={name}
                label={label}
                values={values}
                set={set}
              />
            ))}
          </div>
          <p>
            여기 적은 내용은 상담기록에 저장되며 강사에게 자동으로 공개되지
            않습니다.
          </p>
        </details>
      </>
    );
  return (
    <>
      <p>
        희망 과목과 학습자에게 필요한 지원을 중심으로 관련 영역만 펼쳐
        기록하세요. 기록은 면담과 관찰에 사용하며 점수로 합산하지 않습니다.
      </p>
      {educationTasks.map(([group, tasks], g) => (
        <details key={group}>
          <summary>{group}</summary>
          {tasks.map((title, t) => (
            <Task
              key={title}
              id={"l" + (g + 1) + "_" + (t + 1)}
              title={title}
              daily={false}
              values={values}
              set={set}
            />
          ))}
        </details>
      ))}
    </>
  );
}

export function participationPrintEntries(
  section: string,
  values: Values,
): [string, string][] {
  if (section === "communication") {
    const labels: Record<string, string> = {
      methods: "의사소통 방법",
      methodsOther: "기타 의사소통 방법",
      instruction: "효과적인 교육 안내방법",
      instructionOther: "기타 교육 안내방법",
      expression: "자신의 의사를 표현하는 방법",
      understanding: "설명 이해",
      requests: "필요한 것 요청",
      discomfort: "불편함이나 통증 표현",
      feelings: "감정 표현",
      support: "의사소통 지원",
      preferred: "선호 설명 방식",
      strengths: "의사소통 강점",
      staffSupport: "상담자가 확인한 지원",
      staffInstruction: "적합한 설명방법",
      teacherNotes: "강사에게 전달할 주요 지원사항",
    };
    return Object.entries(labels).flatMap(([key, label]) => {
      const value = get(values, key);
      const options =
        key === "methods"
          ? methods
          : key === "instruction"
            ? instruction
            : null;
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
  const tasks =
    section === "daily"
      ? dailyTasks.map((title, i) => ["d" + (i + 1), title])
      : educationTasks.flatMap(([, items], g) =>
          items.map((title, i) => ["l" + (g + 1) + "_" + (i + 1), title]),
        );
  const fields = [
    ["level", "지원 필요도"],
    ["difficulty", "구체적인 어려움"],
    ["support", "지원방법"],
    ["evidence", "관찰 근거"],
  ];
  const result: [string, string][] = tasks.flatMap(([id, title]) =>
    fields.flatMap(([key, label]) => {
      const value = get(values, id + "." + key);
      return value ? [[title + " · " + label, value] as [string, string]] : [];
    }),
  );
  if (section === "daily" && get(values, "dailySupport"))
    result.unshift(["기존 일상생활 지원 기록", get(values, "dailySupport")]);
  return result;
}
