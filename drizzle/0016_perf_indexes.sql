CREATE INDEX IF NOT EXISTS `messages_conversation` ON `messages` (`conversation_id`,`id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `email_messages_thread` ON `email_messages` (`thread_id`,`id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `jobs_status` ON `jobs` (`status`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `outbox_status_send_after` ON `outbox` (`status`,`send_after`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `leads_phone` ON `leads` (`phone_e164`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `leads_enrich_status` ON `leads` (`enrich_status`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `leads_details_status` ON `leads` (`details_status`);
