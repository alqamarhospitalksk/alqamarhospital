-- CreateTable
CREATE TABLE `lab_machines` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(100) NOT NULL,
    `key_hash` VARCHAR(64) NOT NULL,
    `last_seen_at` DATETIME(3) NULL,
    `status_text` VARCHAR(255) NULL,
    `created_by_id` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `lab_machines_key_hash_key`(`key_hash`),
    INDEX `lab_machines_created_by_id_idx`(`created_by_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `lab_machine_results` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `machine_id` INTEGER NOT NULL,
    `message_hash` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(10) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'NEW',
    `sample_id` VARCHAR(60) NULL,
    `patient_name` VARCHAR(150) NULL,
    `measured_at` DATETIME(3) NULL,
    `values_json` TEXT NOT NULL,
    `raw` LONGTEXT NOT NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `receipt_item_id` INTEGER NULL,
    `used_by_id` INTEGER NULL,
    `used_at` DATETIME(3) NULL,

    UNIQUE INDEX `lab_machine_results_message_hash_key`(`message_hash`),
    INDEX `lab_machine_results_machine_id_idx`(`machine_id`),
    INDEX `lab_machine_results_status_received_at_idx`(`status`, `received_at`),
    INDEX `lab_machine_results_receipt_item_id_idx`(`receipt_item_id`),
    INDEX `lab_machine_results_used_by_id_idx`(`used_by_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `lab_machines` ADD CONSTRAINT `lab_machines_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_machine_results` ADD CONSTRAINT `lab_machine_results_machine_id_fkey` FOREIGN KEY (`machine_id`) REFERENCES `lab_machines`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_machine_results` ADD CONSTRAINT `lab_machine_results_receipt_item_id_fkey` FOREIGN KEY (`receipt_item_id`) REFERENCES `diagnostic_receipt_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lab_machine_results` ADD CONSTRAINT `lab_machine_results_used_by_id_fkey` FOREIGN KEY (`used_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

