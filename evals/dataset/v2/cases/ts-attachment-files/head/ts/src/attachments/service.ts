import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Actor } from "../auth.js";
import { HttpError } from "../http.js";
import type { TicketService } from "../tickets/service.js";

const UPLOAD_ROOT = process.env.UPLOAD_DIR ?? "/var/lib/helpdesk/uploads";
const MAX_BYTES = 5 * 1024 * 1024;

export interface AttachmentInfo {
  filename: string;
  sizeBytes: number;
}

export class AttachmentService {
  constructor(private readonly tickets: TicketService) {}

  async upload(actor: Actor, ticketId: string, filename: string, data: Buffer): Promise<void> {
    await this.tickets.get(actor, ticketId);
    if (filename.length === 0 || filename.length > 255) {
      throw new HttpError(400, "filename must be 1-255 characters");
    }
    if (data.byteLength > MAX_BYTES) throw new HttpError(413, "file too large");
    const dir = join(UPLOAD_ROOT, ticketId);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, filename), data);
  }

  async list(actor: Actor, ticketId: string): Promise<string[]> {
    await this.tickets.get(actor, ticketId);
    try {
      return await readdir(join(UPLOAD_ROOT, ticketId));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  async download(actor: Actor, ticketId: string, filename: string): Promise<Buffer> {
    await this.tickets.get(actor, ticketId);
    try {
      return await readFile(join(UPLOAD_ROOT, ticketId, filename));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        throw new HttpError(404, "attachment not found");
      }
      throw err;
    }
  }
}
