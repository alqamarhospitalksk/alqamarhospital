-- CreateTable
CREATE TABLE `owner_payouts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `amount` DECIMAL(14, 2) NOT NULL,
    `note` VARCHAR(255) NULL,
    `split_json` TEXT NOT NULL,
    `created_by_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `owner_payouts_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
