CREATE TABLE `leads` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`place_id` text NOT NULL,
	`name` text NOT NULL,
	`address` text,
	`category` text,
	`city` text,
	`country` text NOT NULL,
	`lat` real,
	`lng` real,
	`timezone` text,
	`phone_e164` text,
	`phone_type` text DEFAULT 'unknown' NOT NULL,
	`website` text,
	`wa_status` text DEFAULT 'new' NOT NULL,
	`intent` text,
	`status` text DEFAULT 'active' NOT NULL,
	`source_search_id` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`source_search_id`) REFERENCES `searches`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `leads_place_id_unique` ON `leads` (`place_id`);--> statement-breakpoint
CREATE TABLE `search_results` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`search_id` integer NOT NULL,
	`place_id` text NOT NULL,
	`name` text NOT NULL,
	`address` text,
	`category` text,
	`city` text,
	`lat` real,
	`lng` real,
	`phone_raw` text,
	`website` text,
	FOREIGN KEY (`search_id`) REFERENCES `searches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `search_results_search_place` ON `search_results` (`search_id`,`place_id`);--> statement-breakpoint
CREATE TABLE `searches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`keyword` text NOT NULL,
	`country` text NOT NULL,
	`city` text,
	`radius_m` integer,
	`max_results` integer NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL,
	`result_count` integer DEFAULT 0 NOT NULL,
	`error` text,
	`created_at` integer NOT NULL
);
