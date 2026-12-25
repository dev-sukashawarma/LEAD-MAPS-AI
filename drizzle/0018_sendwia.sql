ALTER TABLE `wa_accounts` ADD `provider_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `wa_accounts_provider_id_unique` ON `wa_accounts` (`provider_id`);--> statement-breakpoint
DROP INDEX `wa_accounts_session_dir_unique`;--> statement-breakpoint
ALTER TABLE `wa_accounts` DROP COLUMN `session_dir`;--> statement-breakpoint
ALTER TABLE `wa_accounts` DROP COLUMN `qr`;--> statement-breakpoint
ALTER TABLE `wa_accounts` DROP COLUMN `pairing_code`;--> statement-breakpoint
ALTER TABLE `wa_accounts` DROP COLUMN `pairing_phone`;--> statement-breakpoint
ALTER TABLE `wa_accounts` DROP COLUMN `command`;--> statement-breakpoint
UPDATE `wa_accounts` SET `status` = 'disconnected', `error` = NULL, `next_allowed_at` = NULL;--> statement-breakpoint
DELETE FROM `wa_accounts` WHERE `phone` IS NULL
	AND `id` NOT IN (SELECT `wa_account_id` FROM `conversations` WHERE `wa_account_id` IS NOT NULL)
	AND `id` NOT IN (SELECT `wa_account_id` FROM `outbox` WHERE `wa_account_id` IS NOT NULL);--> statement-breakpoint
ALTER TABLE `campaigns` ADD `template` text;--> statement-breakpoint
ALTER TABLE `outbox` ADD `idempotency_key` text;--> statement-breakpoint
UPDATE `leads` SET `wa_status` = 'new' WHERE `wa_status` = 'queued' AND `id` IN (SELECT `lead_id` FROM `outbox` WHERE `status` = 'pending');--> statement-breakpoint
DELETE FROM `outbox` WHERE `status` = 'pending';--> statement-breakpoint
UPDATE `outbox` SET `status` = 'failed', `last_error` = 'Terputus saat dikirim' WHERE `status` = 'sending';--> statement-breakpoint
UPDATE `campaigns` SET `status` = 'done' WHERE `status` <> 'done';--> statement-breakpoint
UPDATE `messages` SET `status` = 'failed' WHERE `author` = 'human' AND `status` = 'pending';
