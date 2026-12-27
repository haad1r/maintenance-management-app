CREATE TABLE "procedure_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"workorder_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"field_id" text NOT NULL,
	"value" jsonb NOT NULL,
	"answered_by" uuid,
	"answered_at" timestamp with time zone NOT NULL,
	CONSTRAINT "procedure_answers_workorder_id_version_id_field_id_unique" UNIQUE("workorder_id","version_id","field_id")
);
--> statement-breakpoint
ALTER TABLE "workorders" ADD COLUMN "procedure_version_id" uuid;--> statement-breakpoint
ALTER TABLE "workorders" ADD COLUMN "corrective_of" uuid;--> statement-breakpoint
ALTER TABLE "workorders" ADD COLUMN "corrective_field" text;--> statement-breakpoint
ALTER TABLE "procedure_answers" ADD CONSTRAINT "procedure_answers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procedure_answers" ADD CONSTRAINT "procedure_answers_workorder_id_workorders_id_fk" FOREIGN KEY ("workorder_id") REFERENCES "public"."workorders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procedure_answers" ADD CONSTRAINT "procedure_answers_version_id_procedure_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."procedure_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procedure_answers" ADD CONSTRAINT "procedure_answers_answered_by_users_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "procedure_answers_organization_id_index" ON "procedure_answers" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "workorders" ADD CONSTRAINT "workorders_procedure_version_id_procedure_versions_id_fk" FOREIGN KEY ("procedure_version_id") REFERENCES "public"."procedure_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workorders" ADD CONSTRAINT "workorders_corrective_of_workorders_id_fk" FOREIGN KEY ("corrective_of") REFERENCES "public"."workorders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workorders_procedure_version_id_index" ON "workorders" USING btree ("procedure_version_id");--> statement-breakpoint
CREATE INDEX "workorders_corrective_of_index" ON "workorders" USING btree ("corrective_of");