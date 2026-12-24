import { findScreen } from "./administration-catalog";
import { screenGuide } from "./work-forms-guides";

export const formsPage = "문서양식";

// Keys are existing screens, not grants. The shell filters both ends by policy.
export const formRoutes: Record<string, string[]> = {
  "APR-01":["evidence"], "APR-02":["evidence"], "APR-03":["evidence"], "APR-04":["evidence"], "APR-05":["evidence"],
  "HR-03":["teaching","assistant"], "HR-04":["leave"], "HR-05":["trip","expense"],
  "FIN-01":["budget"], "FIN-02":["budget"], "FIN-03":["supplies","budget","evidence"],
  "FIN-04":["evidence","budget"], "FIN-05":["payment","teaching","assistant"], "FIN-06":["budget","evidence"],
  "OPS-01":["plan"], "OPS-02":["meals","meals-request"], "OPS-03":["inventory","supplies"],
  "OPS-04":["safety"], "OPS-05":["volunteer"], "DOC-02":["official"], "DOC-03":["evidence"], "DOC-04":["official","evidence"],
  "EVAL-01":["attendance","lesson","teaching"], "EVAL-02":["monitoring","survey"],
  "EVAL-03":["evidence","monitoring","survey"], "EVAL-04":["evidence","budget"],
  "EDU-08":["plan"], "EDU-01":["course"], "EDU-03":["course","supplies"],
  "EDU-05":["attendance"], "EDU-06":["lesson"], "EDU-11":["meals","meals-request"],
  "DUTY-01":["evidence","plan","leave","trip","expense","lesson","supplies"]
};
for (const id of [...Object.keys(formRoutes), "DEV-04", "SET-03", "SET-04"]) {
  const guide = screenGuide(id);
  if (guide) formRoutes[id] = [...new Set([guide.id, ...formRoutes[id] ?? []])];
}
export function formDestinations(canUse: (page:string)=>boolean) {
  return Object.keys(formRoutes).flatMap(id => {
    const screen = findScreen(id);
    return screen && canUse(screen.page) ? [{id,title:screen.title,href:screen.route}] : [];
  });
}
export type FormDestination = ReturnType<typeof formDestinations>[number];
export function workFormsHref(screenId: string) {
  return "?view=documents-templates" + (Object.hasOwn(formRoutes,screenId) ? "&formSource=" + encodeURIComponent(screenId) : "");
}
