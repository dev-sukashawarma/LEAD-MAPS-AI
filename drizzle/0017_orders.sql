CREATE TABLE IF NOT EXISTS `orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`phone` text NOT NULL,
	`amount` integer NOT NULL,
	`method` text NOT NULL,
	`gateway` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`gateway_ref` text,
	`pay_number` text,
	`biller_code` text,
	`qr_string` text,
	`expires_at` integer,
	`paid_at` integer,
	`checked_at` integer,
	`created_at` integer NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `orders_code_unique` ON `orders` (`code`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `orders_status` ON `orders` (`status`);
