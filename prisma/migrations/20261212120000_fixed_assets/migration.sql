-- CreateTable
CREATE TABLE `shareholders` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(120) NOT NULL,
    `created_by_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `shareholders_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `fixed_assets` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(150) NOT NULL,
    `total_value` DECIMAL(14, 2) NOT NULL,
    `note` VARCHAR(255) NULL,
    `created_by_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `fixed_asset_shares` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `asset_id` INTEGER NOT NULL,
    `shareholder_id` INTEGER NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,

    INDEX `fixed_asset_shares_shareholder_id_idx`(`shareholder_id`),
    UNIQUE INDEX `fixed_asset_shares_asset_id_shareholder_id_key`(`asset_id`, `shareholder_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `fixed_asset_shares` ADD CONSTRAINT `fixed_asset_shares_asset_id_fkey` FOREIGN KEY (`asset_id`) REFERENCES `fixed_assets`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `fixed_asset_shares` ADD CONSTRAINT `fixed_asset_shares_shareholder_id_fkey` FOREIGN KEY (`shareholder_id`) REFERENCES `shareholders`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
