-- AlterTable
ALTER TABLE `users` ADD COLUMN `failed_login_count` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `login_locked_until` DATETIME(3) NULL,
    ADD COLUMN `login_blocked_at` DATETIME(3) NULL;
