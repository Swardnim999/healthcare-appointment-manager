export function summarizeEmailIntegration(outcomes = {}) {
  const entries = Object.values(outcomes).filter(Boolean);
  if (entries.length === 0) {
    return { status: "FAILED", ...outcomes };
  }

  const statuses = entries.map((e) => e.status);
  const allEqual = statuses.every((s) => s === statuses[0]);
  if (allEqual) {
    return { status: statuses[0], ...outcomes };
  }

  if (statuses.includes("ACCEPTED")) {
    return { status: "PARTIAL", ...outcomes };
  }
  if (statuses.includes("QUEUED_FOR_RETRY")) {
    return { status: "QUEUED_FOR_RETRY", ...outcomes };
  }
  if (statuses.includes("UNCONFIGURED")) {
    return { status: "UNCONFIGURED", ...outcomes };
  }
  return { status: "FAILED", ...outcomes };
}

export function summarizeCalendarIntegration(outcomes = {}) {
  const entries = Object.values(outcomes).filter(Boolean);
  if (entries.length === 0) {
    return { status: "NOT_CONNECTED", ...outcomes };
  }

  const statuses = entries.map((e) => e.status);
  const hasSynced = statuses.includes("SYNCHRONIZED");
  const hasFailed = statuses.includes("FAILED");
  const hasNotConnected = statuses.includes("NOT_CONNECTED");

  let status;
  if (hasSynced && !hasFailed && !hasNotConnected) {
    status = "SYNCHRONIZED";
  } else if (!hasSynced && hasFailed && !hasNotConnected) {
    status = "FAILED";
  } else if (!hasSynced && !hasFailed && hasNotConnected) {
    status = "NOT_CONNECTED";
  } else if (hasSynced || hasFailed) {
    status = "PARTIAL";
  } else {
    status = "NOT_CONNECTED";
  }

  return { status, ...outcomes };
}
