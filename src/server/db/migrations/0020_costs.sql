CREATE TABLE "other_costs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigserial NOT NULL,
	"organization_id" uuid NOT NULL,
	"workorder_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"description" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"vendor_id" uuid
);
--> statement-breakpoint
CREATE TABLE "part_uses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigserial NOT NULL,
	"organization_id" uuid NOT NULL,
	"workorder_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"part_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_cost_cents" integer
);
--> statement-breakpoint
CREATE TABLE "planned_parts" (
	"organization_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"part_id" uuid NOT NULL,
	"location_id" uuid,
	"quantity" numeric(14, 3) NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "planned_parts_owner_id_part_id_pk" PRIMARY KEY("owner_id","part_id")
);
--> statement-breakpoint
CREATE TABLE "time_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigserial NOT NULL,
	"organization_id" uuid NOT NULL,
	"workorder_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"user_id" uuid NOT NULL,
	"type" text DEFAULT 'work' NOT NULL,
	"worked_on" date NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"minutes" integer,
	"rate_cents" integer,
	"note" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "hourly_rate_cents" integer;--> statement-breakpoint
ALTER TABLE "stock_moves" ADD COLUMN "workorder_id" uuid;--> statement-breakpoint
ALTER TABLE "other_costs" ADD CONSTRAINT "other_costs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "other_costs" ADD CONSTRAINT "other_costs_workorder_id_workorders_id_fk" FOREIGN KEY ("workorder_id") REFERENCES "public"."workorders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "other_costs" ADD CONSTRAINT "other_costs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "other_costs" ADD CONSTRAINT "other_costs_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "part_uses" ADD CONSTRAINT "part_uses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "part_uses" ADD CONSTRAINT "part_uses_workorder_id_workorders_id_fk" FOREIGN KEY ("workorder_id") REFERENCES "public"."workorders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "part_uses" ADD CONSTRAINT "part_uses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "part_uses" ADD CONSTRAINT "part_uses_part_id_parts_id_fk" FOREIGN KEY ("part_id") REFERENCES "public"."parts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "part_uses" ADD CONSTRAINT "part_uses_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planned_parts" ADD CONSTRAINT "planned_parts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planned_parts" ADD CONSTRAINT "planned_parts_part_id_parts_id_fk" FOREIGN KEY ("part_id") REFERENCES "public"."parts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planned_parts" ADD CONSTRAINT "planned_parts_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_workorder_id_workorders_id_fk" FOREIGN KEY ("workorder_id") REFERENCES "public"."workorders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "other_costs_workorder_id_index" ON "other_costs" USING btree ("workorder_id");--> statement-breakpoint
CREATE INDEX "part_uses_workorder_id_index" ON "part_uses" USING btree ("workorder_id");--> statement-breakpoint
CREATE INDEX "part_uses_part_id_index" ON "part_uses" USING btree ("part_id");--> statement-breakpoint
CREATE INDEX "planned_parts_part_id_index" ON "planned_parts" USING btree ("part_id");--> statement-breakpoint
CREATE INDEX "time_entries_workorder_id_index" ON "time_entries" USING btree ("workorder_id");--> statement-breakpoint
CREATE UNIQUE INDEX "time_entries_one_timer" ON "time_entries" USING btree ("workorder_id","user_id") WHERE minutes is null and deleted_at is null;--> statement-breakpoint
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_workorder_id_workorders_id_fk" FOREIGN KEY ("workorder_id") REFERENCES "public"."workorders"("id") ON DELETE no action ON UPDATE no action;