-- AlterTable
ALTER TABLE `inventory_items` ADD COLUMN `faulty_quantity` DECIMAL(12, 2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `inventory_transactions` ADD COLUMN `amount` DECIMAL(12, 2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `expenses` ADD COLUMN `from_admin_wallet` BOOLEAN NOT NULL DEFAULT false;
