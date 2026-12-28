ALTER TABLE `outbox` ADD `handoff_id` text;--> statement-breakpoint
ALTER TABLE `outbox` ADD `handoff_state` text;--> statement-breakpoint
ALTER TABLE `conversations` ADD `handled_by` text;--> statement-breakpoint
CREATE INDEX `outbox_handoff` ON `outbox` (`handoff_state`,`id`) WHERE `handoff_state` IS NOT NULL;
