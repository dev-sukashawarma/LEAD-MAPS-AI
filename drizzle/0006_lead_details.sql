ALTER TABLE `leads` ADD `details_status` text DEFAULT 'done' NOT NULL;--> statement-breakpoint
-- Leads saved before searches returned ratings: look their rating up once.
UPDATE `leads` SET `details_status` = 'pending' WHERE `rating` IS NULL AND `summary` IS NULL;
