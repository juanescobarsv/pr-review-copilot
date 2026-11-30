import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import type { TicketRepository } from "../src/tickets/repository.js";
import { TicketService } from "../src/tickets/service.js";

const admin: Actor = { id: "a-1", role: "admin" };

describe("TicketService.remove", () => {
  it("deletes an existing ticket", async () => {
    const removed: string[] = [];
    const repo = {
      remove: async (id: string) => {
        removed.push(id);
        return true;
      },
    } as unknown as TicketRepository;
    await new TicketService(repo).remove(admin, "t-1");
    expect(removed).toEqual(["t-1"]);
  });

  it("answers 404 when nothing was deleted", async () => {
    const repo = { remove: async () => false } as unknown as TicketRepository;
    await expect(new TicketService(repo).remove(admin, "t-9")).rejects.toMatchObject({
      status: 404,
    });
  });
});
