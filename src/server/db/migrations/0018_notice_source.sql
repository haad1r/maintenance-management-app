ALTER TABLE "notifications" ADD COLUMN "source_id" uuid;--> statement-breakpoint
CREATE INDEX "notifications_source_id_index" ON "notifications" USING btree ("source_id");