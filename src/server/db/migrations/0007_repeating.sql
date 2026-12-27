ALTER TABLE "workorders" ADD COLUMN "recurrence" jsonb;--> statement-breakpoint
ALTER TABLE "workorders" ADD COLUMN "previous_id" uuid;--> statement-breakpoint
ALTER TABLE "workorders" ADD CONSTRAINT "workorders_previous_id_workorders_id_fk" FOREIGN KEY ("previous_id") REFERENCES "public"."workorders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workorders" ADD CONSTRAINT "workorders_previous_id_unique" UNIQUE("previous_id");