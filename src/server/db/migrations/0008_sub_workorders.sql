ALTER TABLE "workorders" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "workorders" ADD CONSTRAINT "workorders_parent_id_workorders_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."workorders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workorders_parent_id_index" ON "workorders" USING btree ("parent_id");