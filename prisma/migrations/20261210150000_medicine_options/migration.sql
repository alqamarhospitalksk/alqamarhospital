-- CreateTable
CREATE TABLE `medicine_options` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `kind` VARCHAR(10) NOT NULL,
    `name` VARCHAR(30) NOT NULL,
    `created_by_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `medicine_options_kind_name_key`(`kind`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
