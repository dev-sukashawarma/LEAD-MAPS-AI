CREATE TABLE `wa_accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`label` text,
	`session_dir` text NOT NULL,
	`phone` text,
	`status` text DEFAULT 'disconnected' NOT NULL,
	`qr` text,
	`error` text,
	`command` text,
	`next_allowed_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wa_accounts_session_dir_unique` ON `wa_accounts` (`session_dir`);--> statement-breakpoint
ALTER TABLE `conversations` ADD `wa_account_id` integer REFERENCES wa_accounts(id);--> statement-breakpoint
ALTER TABLE `outbox` ADD `wa_account_id` integer REFERENCES wa_accounts(id);