ALTER TABLE `wa_accounts` ADD `link_status` text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE `wa_accounts` ADD `link_qr` text;--> statement-breakpoint
ALTER TABLE `wa_accounts` ADD `link_error` text;--> statement-breakpoint
ALTER TABLE `wa_accounts` ADD `link_command` text;--> statement-breakpoint
ALTER TABLE `wa_accounts` ADD `link_seen_at` integer;--> statement-breakpoint
ALTER TABLE `messages` ADD `echo_id` text;--> statement-breakpoint
CREATE INDEX `messages_echo` ON `messages` (`echo_id`);
