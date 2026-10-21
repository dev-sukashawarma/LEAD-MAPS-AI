CREATE TABLE `telegram_recipients` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`chat_id` integer NOT NULL,
	`name` text NOT NULL,
	`scope` text DEFAULT 'all' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_recipients_chat_id_unique` ON `telegram_recipients` (`chat_id`);