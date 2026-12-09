-- CreateTable
CREATE TABLE `operator_day_closings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `operator_id` INTEGER NOT NULL,
    `period_start` DATETIME(3) NOT NULL,
    `closed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `cash_collected` DECIMAL(12, 2) NOT NULL,
    `cash_refunds` DECIMAL(12, 2) NOT NULL,
    `doctor_payouts` DECIMAL(12, 2) NOT NULL,
    `non_cash_collected` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `expected_cash` DECIMAL(12, 2) NOT NULL,
    `counted_cash` DECIMAL(12, 2) NOT NULL,
    `difference` DECIMAL(12, 2) NOT NULL,
    `note` VARCHAR(500) NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    `received_by_id` INTEGER NULL,
    `received_at` DATETIME(3) NULL,
    `received_amount` DECIMAL(12, 2) NULL,
    `received_note` VARCHAR(500) NULL,

    INDEX `operator_day_closings_operator_id_closed_at_idx`(`operator_id`, `closed_at`),
    INDEX `operator_day_closings_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `operator_day_closings` ADD CONSTRAINT `operator_day_closings_operator_id_fkey` FOREIGN KEY (`operator_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `operator_day_closings` ADD CONSTRAINT `operator_day_closings_received_by_id_fkey` FOREIGN KEY (`received_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
