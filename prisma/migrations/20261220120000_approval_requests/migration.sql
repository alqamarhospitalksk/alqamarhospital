-- CreateTable
CREATE TABLE `approval_requests` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `section` VARCHAR(20) NOT NULL,
    `kind` VARCHAR(40) NOT NULL,
    `entity_type` VARCHAR(40) NOT NULL,
    `entity_id` INTEGER NOT NULL,
    `entity_label` VARCHAR(80) NOT NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    `reason` VARCHAR(500) NOT NULL,
    `before_json` TEXT NOT NULL,
    `changes_json` TEXT NOT NULL,
    `requested_by_id` INTEGER NOT NULL,
    `requested_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `reviewed_by_id` INTEGER NULL,
    `reviewed_at` DATETIME(3) NULL,
    `review_note` VARCHAR(500) NULL,

    INDEX `approval_requests_section_status_idx`(`section`, `status`),
    INDEX `approval_requests_entity_type_entity_id_idx`(`entity_type`, `entity_id`),
    INDEX `approval_requests_requested_by_id_idx`(`requested_by_id`),
    INDEX `approval_requests_reviewed_by_id_idx`(`reviewed_by_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_requested_by_id_fkey` FOREIGN KEY (`requested_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_reviewed_by_id_fkey` FOREIGN KEY (`reviewed_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
