-- CreateTable
CREATE TABLE `bill_discounts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `admission_id` INTEGER NULL,
    `ot_case_id` INTEGER NULL,
    `line_key` VARCHAR(40) NOT NULL,
    `label` VARCHAR(200) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `created_by_id` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `bill_discounts_admission_id_idx`(`admission_id`),
    INDEX `bill_discounts_ot_case_id_idx`(`ot_case_id`),
    INDEX `bill_discounts_created_by_id_idx`(`created_by_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `bill_discounts` ADD CONSTRAINT `bill_discounts_admission_id_fkey` FOREIGN KEY (`admission_id`) REFERENCES `admissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `bill_discounts` ADD CONSTRAINT `bill_discounts_ot_case_id_fkey` FOREIGN KEY (`ot_case_id`) REFERENCES `ot_cases`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `bill_discounts` ADD CONSTRAINT `bill_discounts_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
