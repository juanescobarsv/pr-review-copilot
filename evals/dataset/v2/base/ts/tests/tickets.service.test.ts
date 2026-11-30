import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import { canTransition, TicketService } from "../src/tickets/service.js";
import type { TicketRepository } from "../src/tickets/repository.js";
import type { Ticket } from "../src/types.js";

const requester: Actor = { id: "u-1", role: "requester" };
const stranger: Actor = { id: "u-2", role: "requester" };
const agent: Actor = { id: "a-1", role: "agent" };

function ticket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: "t-1",
    title: "Printer on fire",
    body: "Smoke from tray 2",
    status: "open",
    priority: "high",
    requesterId: requester.id,
    assigneeId: null,
    createdAt: new Date("2026-05-01T09:00:00Z"),
    updatedAt: new Date("2026-05-01T09:00:00Z"),
    resolvedAt: null,
    ...overrides,
  };
}

function service(stored: Ticket | null) {
  const repo = {
    findById: async () => stored,
    setStatus: async () => undefined,
  } as unknown as TicketRepository;
  return new TicketService(repo);
}

describe("canTransition", () => {
  it("allows reopening a resolved ticket", () => {
    expect(canTransition("resolved", "open")).toBe(true);
  });

  it("never leaves closed", () => {
    expect(canTransition("closed", "open")).toBe(false);
  });
});

describe("TicketService.get", () => {
  it("returns the ticket to its requester", async () => {
    await expect(service(ticket()).get(requester, "t-1")).resolves.toMatchObject({ id: "t-1" });
  });

  it("answers 404 to another requester", async () => {
    await expect(service(ticket()).get(stranger, "t-1")).rejects.toMatchObject({ status: 404 });
  });

  it("lets an agent read any ticket", async () => {
    await expect(service(ticket()).get(agent, "t-1")).resolves.toBeDefined();
  });
});

describe("TicketService.changeStatus", () => {
  it("rejects an illegal transition", async () => {
    const svc = service(ticket({ status: "closed" }));
    await expect(svc.changeStatus(agent, "t-1", "open")).rejects.toMatchObject({ status: 409 });
  });
});
