ALTER TABLE `conversations` ADD `wa_from_phone` text;--> statement-breakpoint
UPDATE `conversations` SET `wa_from_phone` = (SELECT `phone` FROM `wa_accounts` WHERE `wa_accounts`.`id` = `conversations`.`wa_account_id`) WHERE `wa_account_id` IS NOT NULL;
