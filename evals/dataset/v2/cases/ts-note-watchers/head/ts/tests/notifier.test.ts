import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import type { Mailer, WatcherDirectory } from "../src/notes/notifier.js";
import type { NoteRepository } from "../src/notes/repository.js";
import { NoteService } from "../src/notes/service.js";
import type { TicketService } from "../src/tickets/service.js";

const agent: Actor = { id: "a-1", role: "agent" };

function service(sent: string[]) {
  const notes = { insert: async (n: unknown) => n } as unknown as NoteRepository;
  const tickets = { get: async () => ({ id: "t-1", title: "Broken link" }) } as unknown as TicketService;
  const watchers: WatcherDirectory = { emailsFor: async () => ["a@example.test", "b@example.test"] };
  const mailer: Mailer = {
    send: async (to) => {
      sent.push(to);
    },
  };
  return new NoteService(notes, tickets, watchers, mailer);
}

describe("NoteService watchers", () => {
  it("emails every watcher on a public reply", async () => {
    const sent: string[] = [];
    await service(sent).add(agent, "t-1", "Fixed");
    expect(sent).toEqual(["a@example.test", "b@example.test"]);
  });

  it("stays quiet for internal notes", async () => {
    const sent: string[] = [];
    await service(sent).add(agent, "t-1", "Customer is rude", true);
    expect(sent).toEqual([]);
  });
});
