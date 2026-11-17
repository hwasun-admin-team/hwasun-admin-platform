import { it, expect } from "vitest";
import {
  newMealState,
  mealWeeks,
  mealTotals,
  parseMealState,
} from "../src/meals-model";
it("aligns selected weekdays and month boundaries without phantom dates", () => {
  const weeks = mealWeeks("2026-10", [1, 2, 3, 4]);
  expect(weeks[0]).toEqual(["", "", "", "2026-10-01"]);
  expect(weeks.flat().filter(Boolean)).toHaveLength(17);
  expect(
    mealWeeks("2026-08", [1, 2, 3, 4, 5]).flat().filter(Boolean),
  ).toHaveLength(21);
  expect(() => mealWeeks("2026-13", [1])).toThrow();
  expect(() => mealWeeks("2026-10", [])).toThrow();
});
it("counts requested weekdays separately from unconfirmed consent", () => {
  const state = newMealState("2026-10");
  state.applicants = [
    {
      id: "synthetic",
      name: "가상교육생",
      group: "unconfirmed",
      days: [true, false, true, false, false],
      consent: "unconfirmed",
      note: "",
    },
  ];
  expect(mealTotals(state.applicants)).toEqual([1, 0, 1, 0, 0]);
  expect(parseMealState(state)).toEqual(state);
});
it("rejects malformed archive rows and invalid calendar dates", () => {
  const s = newMealState("2026-10");
  expect(() =>
    parseMealState({ ...s, applicants: [{ id: "x", days: [true] }] }),
  ).toThrow();
  expect(() =>
    parseMealState({
      ...s,
      days: {
        "2026-10-32": {
          closed: false,
          note: "",
          photos: [],
          menuImage: "",
          menuText: "",
          menuMode: "photo",
        },
      },
    }),
  ).toThrow();
});
