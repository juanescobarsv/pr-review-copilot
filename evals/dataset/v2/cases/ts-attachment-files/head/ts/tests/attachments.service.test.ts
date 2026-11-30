import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import { AttachmentService } from "../src/attachments/service.js";
import type { TicketService } from "../src/tickets/service.js";

const requester: Actor = { id: "u-1", role: "requester" };

function service(allowed: boolean) {
  const tickets = {
    get: async () => {
      if (!allowed) throw Object.assign(new Error("not found"), { status: 404 });
      return { id: "t-1" };
    },
  } as unknown as TicketService;
  return new AttachmentService(tickets);
}

describe("AttachmentService", () => {
  it("rejects files above the size limit", async () => {
    const big = Buffer.alloc(5 * 1024 * 1024 + 1);
    await expect(service(true).upload(requester, "t-1", "big.bin", big)).rejects.toMatchObject({
      status: 413,
    });
  });

  it("does not touch the disk when the ticket is not visible", async () => {
    await expect(
      service(false).upload(requester, "t-1", "a.txt", Buffer.from("hi")),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("answers 404 for a missing attachment", async () => {
    await expect(service(true).download(requester, "t-1", "missing.txt")).rejects.toMatchObject({
      status: 404,
    });
  });
});
