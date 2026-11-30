import { describe, expect, it } from "vitest";
import { renderTranscript } from "../src/export/transcript.js";
import type { Note, Ticket } from "../src/types.js";

const ticket: Ticket = {
  id: "t-1",
  title: "Cannot log in",
  body: "Password reset email never arrives.",
  status: "open",
  priority: "normal",
  requesterId: "u-1",
  assigneeId: null,
  createdAt: new Date("2026-05-01T09:00:00Z"),
  updatedAt: new Date("2026-05-01T09:00:00Z"),
  resolvedAt: null,
};

const notes: Note[] = [
  {
    id: "n-1",
    ticketId: "t-1",
    authorId: "a-1",
    body: "Checked the mail logs.",
    internal: false,
    createdAt: new Date("2026-05-01T09:30:00Z"),
  },
];

describe("renderTranscript", () => {
  it("starts with the title and ends with the conversation", () => {
    const text = renderTranscript(ticket, notes);
    expect(text.startsWith("# Cannot log in")).toBe(true);
    expect(text).toContain("Checked the mail logs.");
  });
});
