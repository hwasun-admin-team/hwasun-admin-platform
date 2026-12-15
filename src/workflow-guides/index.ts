import type { Guide } from "./types";
import { pilots } from "./pilots";
import { controls } from "./controls";
import { records } from "./records";
import { operations } from "./operations";
import { finance } from "./finance";
import { approvals } from "./approvals";

export const workflowGuides: Readonly<Partial<Record<string, Guide>>> = {
  ...pilots, ...controls, ...records, ...operations, ...finance, ...approvals,
};
