import { HttpError } from "../http.js";
import type { GiftCard, GiftCardRepository } from "./repository.js";

/** No 0/O or 1/I so codes can be read out over the phone. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 12;

export function generateCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export class GiftCardService {
  constructor(private readonly cards: GiftCardRepository) {}

  async issue(balanceCents: number): Promise<GiftCard> {
    if (!Number.isInteger(balanceCents) || balanceCents <= 0) {
      throw new HttpError(400, "balanceCents must be a positive integer");
    }
    const card = { code: generateCode(), balanceCents };
    await this.cards.create(card);
    return card;
  }

  /** Takes `amountCents` off the card and returns the new balance. */
  async redeem(code: string, amountCents: number): Promise<number> {
    const card = await this.cards.findByCode(code);
    if (!card) throw new HttpError(404, "unknown gift card");
    const remaining = card.balanceCents - amountCents;
    await this.cards.setBalance(code, remaining);
    return remaining;
  }
}
