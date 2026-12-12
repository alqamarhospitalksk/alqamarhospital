-- AlterTable
ALTER TABLE `emergency_visits` MODIFY `patient_id` INTEGER NULL,
    ADD COLUMN `walk_in_name` VARCHAR(150) NULL;
