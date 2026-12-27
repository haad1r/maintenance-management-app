CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"mode" text DEFAULT 'fixed' NOT NULL,
	"start_date" date NOT NULL,
	"horizon_days" integer DEFAULT 14 NOT NULL,
	"start_days_before" integer DEFAULT 0 NOT NULL,
	"priority" text DEFAULT 'none' NOT NULL,
	"estimated_minutes" integer,
	"targets" jsonb NOT NULL,
	"intervals" jsonb NOT NULL,
	"state" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "procedures" ADD COLUMN "made_for" text;--> statement-breakpoint
ALTER TABLE "workorders" ADD COLUMN "plan_id" uuid;--> statement-breakpoint
ALTER TABLE "workorders" ADD COLUMN "plan_target_id" uuid;--> statement-breakpoint
ALTER TABLE "workorders" ADD COLUMN "plan_intervals" jsonb;--> statement-breakpoint
ALTER TABLE "workorders" ADD COLUMN "plan_due" date;--> statement-breakpoint
ALTER TABLE "workorders" ADD COLUMN "plan_settled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plans_organization_id_index" ON "plans" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "workorders" ADD CONSTRAINT "workorders_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "procedures_made_for_index" ON "procedures" USING btree ("made_for");--> statement-breakpoint
CREATE INDEX "workorders_plan_id_index" ON "workorders" USING btree ("plan_id");