-- The Store Admin role (existing users keep theirs) and the money added to the store wallet. Additive only.
-- AlterTable
ALTER TABLE `users` MODIFY `role` ENUM('OPERATOR', 'MANAGEMENT', 'LAB', 'MEDICAL_STORE', 'STORE_ADMIN') NOT NULL;

-- CreateTable
CREATE TABLE `store_wallet_funds` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `source` VARCHAR(10) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `note` VARCHAR(255) NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    `requested_by_id` INTEGER NOT NULL,
    `requested_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `approved_at` DATETIME(3) NULL,
    `reviewed_by_id` INTEGER NULL,
    `reviewed_at` DATETIME(3) NULL,
    `review_note` VARCHAR(255) NULL,

    INDEX `store_wallet_funds_status_idx`(`status`),
    INDEX `store_wallet_funds_requested_by_id_idx`(`requested_by_id`),
    INDEX `store_wallet_funds_reviewed_by_id_idx`(`reviewed_by_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `store_wallet_funds` ADD CONSTRAINT `store_wallet_funds_requested_by_id_fkey` FOREIGN KEY (`requested_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_wallet_funds` ADD CONSTRAINT `store_wallet_funds_reviewed_by_id_fkey` FOREIGN KEY (`reviewed_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
