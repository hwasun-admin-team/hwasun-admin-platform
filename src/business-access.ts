export type BusinessRole = "director" | "staff" | "instructor";
export type StaffFocus = "education" | "finance";

/** Presentation contract only; this does not grant API, document, or RLS access. */
export type BusinessAccess =
  | { role: "director" }
  | { role: "staff"; staffFocus: StaffFocus }
  | { role: "instructor" };

const invalidProperty = Symbol("invalid property");

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// Metadata comes from JSON. Ignore prototype properties and reject accessors
// without executing them if an unexpected object reaches this boundary.
function ownData(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (!descriptor) return undefined;
  return Object.hasOwn(descriptor, "value")
    ? descriptor.value
    : invalidProperty;
}

/**
 * Parse only server-controlled app_metadata on a user verified by getUser().
 * The caller must clear this presentation state on auth/project changes.
 * Development membership roles, user_metadata, URLs and browser storage are
 * deliberately not alternative sources. Real actions still require API/RLS
 * authorization independently of the returned dashboard role.
 */
export function resolveBusinessAccess(
  user: unknown,
  projectId: string,
): BusinessAccess | null {
  if (
    typeof projectId !== "string" ||
    !projectId ||
    projectId.trim() !== projectId ||
    ["__proto__", "prototype", "constructor"].includes(projectId)
  ) {
    return null;
  }

  try {
    if (!isRecord(user)) return null;
    const userId = ownData(user, "id");
    if (typeof userId !== "string" || !userId.trim()) return null;

    const metadata = ownData(user, "app_metadata");
    if (!isRecord(metadata)) return null;
    const assignments = ownData(metadata, "hwasun_admin_roles");
    if (!isRecord(assignments)) return null;
    const assignment = ownData(assignments, projectId);
    if (!isRecord(assignment)) return null;

    const role = ownData(assignment, "role");
    if (role !== "director" && role !== "staff" && role !== "instructor") {
      return null;
    }
    const focus = ownData(assignment, "staff_focus");
    if (
      focus !== undefined &&
      (typeof focus !== "string" ||
        (focus.trim() !== "" && focus !== "education" && focus !== "finance"))
    ) {
      return null;
    }

    if (role === "staff") {
      return {
        role,
        staffFocus: focus === "finance" ? "finance" : "education",
      };
    }
    return { role };
  } catch {
    // Malformed objects, including proxies, must not retain a previous role.
    return null;
  }
}
