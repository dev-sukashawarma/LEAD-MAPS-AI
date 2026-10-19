ALTER TABLE `leads` ADD `kind` text DEFAULT 'business' NOT NULL;--> statement-breakpoint
ALTER TABLE `leads` ADD `email` text;--> statement-breakpoint
ALTER TABLE `leads` ADD `linkedin` text;--> statement-breakpoint
ALTER TABLE `leads` ADD `enrich_status` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `searches` ADD `kind` text DEFAULT 'business' NOT NULL;--> statement-breakpoint
ALTER TABLE `searches` ADD `keywords` text;--> statement-breakpoint
UPDATE `leads` SET `enrich_status` = 'pending' WHERE `website` IS NOT NULL;