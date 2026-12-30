export type NetworkEntry = Record<string, string>;
export const unknownAnswers = [
  "잘 모르겠음",
  "미확인",
  "해당 없음",
  "응답하지 않음",
];
export const unknown = (value?: string) =>
  !value || unknownAnswers.includes(value);
export const generations = [
  "조부모 세대",
  "부모 세대",
  "학습자와 같은 세대",
  "자녀 세대",
  "손자녀 세대",
];
export const relationTypes = [
  "조부모",
  "부모",
  "배우자",
  "형제·자매",
  "자녀",
  "손자녀",
  "친척",
  "기타",
];
const generationByRelation: Record<string, number> = {
  조부모: 0,
  부모: 1,
  배우자: 2,
  "형제·자매": 2,
  자녀: 3,
  손자녀: 4,
};
export function familyGeneration(person: NetworkEntry) {
  return person.generation
    ? generations.indexOf(person.generation)
    : (generationByRelation[person.relation] ?? -1);
}
export function networkLayout(people: NetworkEntry[], radial = false) {
  const learner: NetworkEntry = {
    id: "learner",
    name: "학습자",
    generation: generations[2],
  };
  const nodes = [learner, ...people];
  const width = 860;
  const ringCount = Math.max(1, Math.ceil(people.length / 12));
  const groups = [...generations.keys(), -1].map((g) =>
    nodes.filter((node) => familyGeneration(node) === g),
  );
  const height = radial
    ? 140 + ringCount * 126
    : groups.reduce(
        (total, group) =>
          total + (group.length ? 120 * Math.ceil(group.length / 5) : 0),
        40,
      );
  const positions: Record<string, { x: number; y: number }> = {};
  if (radial) {
    positions.learner = { x: width / 2, y: height / 2 };
    people.forEach((person, index) => {
      const ring = Math.floor(index / 12) + 1;
      const angle =
        (Math.PI * 2 * (index % 12)) /
          Math.min(12, people.length - (ring - 1) * 12) -
        Math.PI / 2;
      positions[person.id] = {
        x: width / 2 + Math.cos(angle) * (175 + (ring - 1) * 70),
        y: height / 2 + Math.sin(angle) * ring * 58,
      };
    });
  } else {
    let top = 54;
    for (const group of groups) {
      group.forEach((person, index) => {
        const count = Math.min(5, group.length - Math.floor(index / 5) * 5);
        positions[person.id] = {
          x: (width * ((index % 5) + 1)) / (count + 1),
          y: top + Math.floor(index / 5) * 120,
        };
      });
      top += 120 * Math.ceil(group.length / 5);
    }
  }
  for (const person of people) {
    const point = positions[person.id];
    point.x = Math.min(
      width - 72,
      Math.max(72, point.x + (Number(person.dx) || 0)),
    );
    point.y = Math.min(
      height - 26,
      Math.max(26, point.y + (Number(person.dy) || 0)),
    );
  }
  return { nodes, positions, width, height };
}
export function networkEdges(people: NetworkEntry[], radial = false) {
  const ids = new Set(["learner", ...people.map((person) => person.id)]);
  const edges: NetworkEntry[] = [];
  const add = (from: string, to: string, label: string, kind: string) => {
    if (!ids.has(from) || !ids.has(to) || from === to) return;
    if (
      !edges.some(
        (edge) =>
          edge.kind === kind &&
          ((edge.from === from && edge.to === to) ||
            (kind === "partner" && edge.from === to && edge.to === from)),
      )
    )
      edges.push({ from, to, label, kind });
  };
  for (const person of people) {
    if (radial) {
      const planned =
        person.using !== "예" &&
        (person.referral === "예" || person.referral === "필요해요.");
      add(
        "learner",
        person.id,
        planned
          ? "향후 연계"
          : unknown(person.bond)
            ? "관계 미확인"
            : person.bond,
        planned ? "planned" : "support",
      );
      continue;
    }
    if (person.relation === "부모")
      add(person.id, "learner", "부모·자녀", "parent");
    if (person.relation === "자녀")
      add("learner", person.id, "부모·자녀", "parent");
    if (person.parentId)
      add(person.parentId, person.id, "확인한 부모·자녀", "parent");
    if (person.secondParentId)
      add(person.secondParentId, person.id, "확인한 부모·자녀", "parent");
    if (!unknown(person.marital) && person.partnerId)
      add(person.id, person.partnerId, person.marital, "partner");
    if (!unknown(person.bond))
      add("learner", person.id, person.bond, "emotional");
  }
  return edges;
}
export function networkIssues(people: NetworkEntry[]) {
  return people.filter(
    (person) =>
      familyGeneration(person) < 0 ||
      unknown(person.relation) ||
      (["배우자", "조부모", "손자녀"].includes(person.relation) &&
        !person.parentId &&
        (unknown(person.marital) || !person.partnerId)) ||
      (!unknown(person.marital) && !person.partnerId),
  );
}
