import { ReviewRunRequest, type ModelId, type ReviewRunRequestInput } from "@prc/shared";

export interface PlaygroundForm {
  source: "sample" | "url";
  prUrl: string;
  sampleId: string;
  model: ModelId;
  keySource: "server" | "byo";
  byoKey: string;
  mode: "live" | "recorded";
}

export type BuiltRequest =
  { ok: true; input: ReviewRunRequestInput } | { ok: false; errors: string[] };

/**
 * Builds the raw request (never a parsed one: parsing wraps `byoKey`) and validates it with the
 * shared schema so the form shows the same messages as the API. Key text is never echoed in errors.
 */
export function buildRequest(form: PlaygroundForm): BuiltRequest {
  const recorded = form.source === "sample" && form.mode === "recorded";
  const keySource = recorded ? "server" : form.keySource;
  const input: ReviewRunRequestInput = {
    ...(form.source === "url" ? { prUrl: form.prUrl } : { sampleId: form.sampleId }),
    model: form.model,
    keySource,
    ...(keySource === "byo" ? { byoKey: form.byoKey } : {}),
    mode: form.source === "url" ? "live" : form.mode,
  };
  const parsed = ReviewRunRequest.safeParse(input);
  if (parsed.success) return { ok: true, input };
  return { ok: false, errors: [...new Set(parsed.error.issues.map((i) => i.message))] };
}
