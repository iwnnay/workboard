CREATE TABLE `app_setting` (
	`id` text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
	`settings` text DEFAULT '{}' NOT NULL,
	`updated_at` text NOT NULL
);
