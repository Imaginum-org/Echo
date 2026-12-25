import type { IssueStatus } from "@mkt/db";

export const ISSUE_STATUS_LABEL: Record<IssueStatus, string> = {
  drafting: "Writing",
  needs_attention: "Needs you",
  pending_review: "In review window",
  approved: "Approved",
  sending: "Sending",
  sent: "Sent",
  rejected: "Rejected",
  failed: "Stopped",
};
