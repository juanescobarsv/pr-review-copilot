const CARRIER_BASE_URL = "https://rates.carrier.example/v2";
const CARRIER_API_KEY = "cxk-live-0000-1111-2222-3333";

export interface RateRequest {
  destinationZip: string;
  weightGrams: number;
}

/** Live ground-shipping quotes from the carrier; replaces the flat shipping rate. */
export class CarrierClient {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async quoteCents(req: RateRequest): Promise<number> {
    try {
      const res = await this.fetchImpl(`${CARRIER_BASE_URL}/rates`, {
        method: "POST",
        headers: { authorization: `Bearer ${CARRIER_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ to: req.destinationZip, weight_g: req.weightGrams, service: "ground" }),
        signal: AbortSignal.timeout(2000),
      });
      const data = (await res.json()) as { amount_cents: number };
      return data.amount_cents;
    } catch {
      return 0;
    }
  }
}
