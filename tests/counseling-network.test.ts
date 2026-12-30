import { describe, expect, it } from "vitest";
import {
  networkEdges,
  networkIssues,
  networkLayout,
  type NetworkEntry,
} from "../src/counseling-network";

describe("question-based counseling diagrams", () => {
  it("places each sibling separately and does not infer relationships between relatives", () => {
    const family: NetworkEntry[] = [
      { id: "parent-a", relation: "부모" },
      { id: "parent-b", relation: "부모" },
      { id: "sibling-a", relation: "형제·자매" },
      { id: "sibling-b", relation: "형제·자매" },
      { id: "grandparent", relation: "조부모" },
    ];
    const edges = networkEdges(family);
    expect(edges.map(({ from, to }) => [from, to])).toEqual([
      ["parent-a", "learner"],
      ["parent-b", "learner"],
    ]);
    const { positions } = networkLayout(family);
    expect(positions["sibling-a"]).not.toEqual(positions["sibling-b"]);
    expect(positions["parent-a"].y).toBeLessThan(positions.learner.y);
    expect(positions["sibling-a"].y).toBe(positions.learner.y);
    expect(networkIssues(family).map((person) => person.id)).toContain(
      "grandparent",
    );
  });

  it("draws only the confirmed marriage and parent links and retains position overrides", () => {
    const family: NetworkEntry[] = [
      {
        id: "parent-a",
        relation: "부모",
        partnerId: "parent-b",
        marital: "이혼",
        dx: "24",
      },
      {
        id: "parent-b",
        relation: "부모",
        partnerId: "parent-a",
        marital: "이혼",
      },
      { id: "grandparent", relation: "조부모" },
    ];
    const entries = [
      ...family.slice(0, 1),
      { ...family[1], parentId: "grandparent" },
      family[2],
    ];
    const edges = networkEdges(entries);
    expect(edges.filter((edge) => edge.kind === "partner")).toEqual([
      { from: "parent-a", to: "parent-b", kind: "partner", label: "이혼" },
    ]);
    expect(edges).toContainEqual({
      from: "grandparent",
      to: "parent-b",
      kind: "parent",
      label: "확인한 부모·자녀",
    });
    expect(
      networkLayout(entries).positions["parent-a"].x -
        networkLayout(entries.map((person) => ({ ...person, dx: "0" })))
          .positions["parent-a"].x,
    ).toBe(24);
  });

  it("keeps frequent contact neutral when quality is unknown and separates planned referrals", () => {
    const edges = networkEdges(
      [
        { id: "actual", using: "예", frequency: "매일" },
        { id: "future", using: "아니요", referral: "예" },
      ],
      true,
    );
    expect(edges.map(({ kind, label }) => [kind, label])).toEqual([
      ["support", "관계 미확인"],
      ["planned", "향후 연계"],
    ]);
  });
});
