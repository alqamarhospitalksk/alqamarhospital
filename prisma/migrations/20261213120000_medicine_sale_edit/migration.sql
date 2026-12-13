-- AlterTable
ALTER TABLE `medicine_sales` ADD COLUMN `edited_from_sale_id` INTEGER NULL;

-- CreateIndex
CREATE INDEX `medicine_sales_edited_from_sale_id_idx` ON `medicine_sales`(`edited_from_sale_id`);

-- AddForeignKey
ALTER TABLE `medicine_sales` ADD CONSTRAINT `medicine_sales_edited_from_sale_id_fkey` FOREIGN KEY (`edited_from_sale_id`) REFERENCES `medicine_sales`(`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;
