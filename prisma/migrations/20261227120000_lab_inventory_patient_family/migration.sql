-- AlterTable
ALTER TABLE `patients` ADD COLUMN `family_id` INTEGER NULL,
    ADD COLUMN `guardian_relation` VARCHAR(10) NOT NULL DEFAULT 'FATHER';

-- CreateTable
CREATE TABLE `lab_inventory_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(150) NOT NULL,
    `type` VARCHAR(30) NOT NULL,
    `unit` VARCHAR(30) NOT NULL,
    `usage_note` VARCHAR(255) NULL,
    `quantity` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `low_stock_at` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_by_id` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `lab_inventory_items_name_key`(`name`),
    INDEX `lab_inventory_items_created_by_id_idx`(`created_by_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `lab_inventory_supplies` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `item_id` INTEGER NOT NULL,
    `quantity` DECIMAL(12, 2) NOT NULL,
    `cost` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `note` VARCHAR(255) NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    `received_quantity` DECIMAL(12, 2) NULL,
    `close_note` VARCHAR(255) NULL,
    `sent_by_id` INTEGER NOT NULL,
    `sent_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `closed_by_id` INTEGER NULL,
    `closed_at` DATETIME(3) NULL,

    INDEX `lab_inventory_supplies_item_id_idx`(`item_id`),
    INDEX `lab_inventory_supplies_status_idx`(`status`),
    INDEX `lab_inventory_supplies_sent_by_id_idx`(`sent_by_id`),
    INDEX `lab_inventory_supplies_closed_by_id_idx`(`closed_by_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `lab_inventory_movements` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `item_id` INTEGER NOT NULL,
    `type` VARCHAR(12) NOT NULL,
    `quantity` DECIMAL(12, 2) NOT NULL,
    `receipt_item_id` INTEGER NULL,
    `note` VARCHAR(255) NULL,
    `user_id` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `lab_inventory_movements_item_id_created_at_idx`(`item_id`, `created_at`),
    INDEX `lab_inventory_movements_receipt_item_id_idx`(`receipt_item_id`),
    INDEX `lab_inventory_movements_user_id_idx`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `lab_test_inventory` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `catalog_item_id` INTEGER NOT NULL,
    `item_id` INTEGER NOT NULL,
    `quantity` DECIMAL(12, 2) NOT NULL,

    INDEX `lab_test_inventory_item_id_idx`(`item_id`),
    UNIQUE INDEX `lab_test_inventory_catalog_item_id_item_id_key`(`catalog_item_id`, `item_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `patients_family_id_idx` ON `patients`(`family_id`);

-- AddForeignKey
ALTER TABLE `lab_inventory_items` ADD CONSTRAINT `lab_inventory_items_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_inventory_supplies` ADD CONSTRAINT `lab_inventory_supplies_item_id_fkey` FOREIGN KEY (`item_id`) REFERENCES `lab_inventory_items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_inventory_supplies` ADD CONSTRAINT `lab_inventory_supplies_sent_by_id_fkey` FOREIGN KEY (`sent_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_inventory_supplies` ADD CONSTRAINT `lab_inventory_supplies_closed_by_id_fkey` FOREIGN KEY (`closed_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_inventory_movements` ADD CONSTRAINT `lab_inventory_movements_item_id_fkey` FOREIGN KEY (`item_id`) REFERENCES `lab_inventory_items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_inventory_movements` ADD CONSTRAINT `lab_inventory_movements_receipt_item_id_fkey` FOREIGN KEY (`receipt_item_id`) REFERENCES `diagnostic_receipt_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_inventory_movements` ADD CONSTRAINT `lab_inventory_movements_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_test_inventory` ADD CONSTRAINT `lab_test_inventory_catalog_item_id_fkey` FOREIGN KEY (`catalog_item_id`) REFERENCES `diagnostic_catalog_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_test_inventory` ADD CONSTRAINT `lab_test_inventory_item_id_fkey` FOREIGN KEY (`item_id`) REFERENCES `lab_inventory_items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
