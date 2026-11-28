CREATE TABLE "daily_budget" (
	"day" date PRIMARY KEY NOT NULL,
	"spent_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"reserved_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"runs" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "daily_budget_spent_nonneg" CHECK ("daily_budget"."spent_usd" >= 0),
	CONSTRAINT "daily_budget_reserved_nonneg" CHECK ("daily_budget"."reserved_usd" >= 0),
	CONSTRAINT "daily_budget_runs_nonneg" CHECK ("daily_budget"."runs" >= 0)
);
--> statement-breakpoint
CREATE TABLE "eval_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset_version" text NOT NULL,
	"model" text NOT NULL,
	"engine" text NOT NULL,
	"prompt_version" text NOT NULL,
	"trials" integer DEFAULT 1 NOT NULL,
	"synthetic" boolean DEFAULT false NOT NULL,
	"git_sha" text,
	"precision" real,
	"recall" real,
	"f1" real,
	"critical_recall" real,
	"cost_median_usd" numeric(10, 6),
	"latency_p95_ms" integer,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "github_cache" (
	"owner" text NOT NULL,
	"repo" text NOT NULL,
	"head_sha" text NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_cache_owner_repo_head_sha_key_pk" PRIMARY KEY("owner","repo","head_sha","key")
);
--> statement-breakpoint
CREATE TABLE "posted_reviews" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"head_sha" text NOT NULL,
	"comment_idxs" jsonb NOT NULL,
	"payload" jsonb,
	"github_review_id" bigint,
	"html_url" text,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "review_comments" (
	"run_id" uuid NOT NULL,
	"idx" integer NOT NULL,
	"path" text NOT NULL,
	"line" integer NOT NULL,
	"end_line" integer,
	"severity" text NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"suggestion" text,
	CONSTRAINT "review_comments_run_idx_uq" UNIQUE("run_id","idx")
);
--> statement-breakpoint
CREATE TABLE "review_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pr_url" text NOT NULL,
	"owner" text NOT NULL,
	"repo" text NOT NULL,
	"pr_number" integer NOT NULL,
	"head_sha" text,
	"base_sha" text,
	"repo_private" boolean,
	"source" text DEFAULT 'live' NOT NULL,
	"engine" text NOT NULL,
	"model" text NOT NULL,
	"key_source" text DEFAULT 'server' NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"partial" boolean DEFAULT false NOT NULL,
	"skipped_files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sample_id" text,
	"risk_score" integer,
	"summary" text,
	"result" jsonb,
	"repaired" boolean DEFAULT false NOT NULL,
	"turns" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"sdk_cost_usd" numeric(10, 6),
	"reserved_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"budget_day" date,
	"latency_ms" integer,
	"first_event_ms" integer,
	"error_code" text,
	"error_message" text,
	"trace_id" text,
	"prompt_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "tool_calls" (
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"turn" integer NOT NULL,
	"tool" text NOT NULL,
	"input" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ok" boolean NOT NULL,
	"error_code" text,
	"duration_ms" integer NOT NULL,
	"output_bytes" integer NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_calls_run_seq_uq" UNIQUE("run_id","seq")
);
--> statement-breakpoint
ALTER TABLE "posted_reviews" ADD CONSTRAINT "posted_reviews_run_id_review_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."review_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_run_id_review_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."review_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_run_id_review_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."review_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_runs_created_at_idx" ON "review_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "review_runs_model_created_at_idx" ON "review_runs" USING btree ("model","created_at");--> statement-breakpoint
CREATE INDEX "review_runs_running_idx" ON "review_runs" USING btree ("created_at") WHERE "review_runs"."status" = 'running';