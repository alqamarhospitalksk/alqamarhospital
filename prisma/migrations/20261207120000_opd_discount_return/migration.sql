-- AlterTable
ALTER TABLE `opd_visits` ADD COLUMN `discount_amount` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `discount_reason` VARCHAR(255) NULL,
    ADD COLUMN `status` VARCHAR(12) NOT NULL DEFAULT 'ACTIVE',
    ADD COLUMN `returned_at` DATETIME(3) NULL,
    ADD COLUMN `return_reason` VARCHAR(500) NULL,
    ADD COLUMN `returned_by_id` INTEGER NULL;

-- AddForeignKey
ALTER TABLE `opd_visits` ADD CONSTRAINT `opd_visits_returned_by_id_fkey` FOREIGN KEY (`returned_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
