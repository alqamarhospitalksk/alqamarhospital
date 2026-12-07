-- Day closing: suppliers paid in cash from the store drawer. Existing closings get 0.
ALTER TABLE `medicine_day_closings` ADD COLUMN `supplier_cash_paid` DECIMAL(12, 2) NOT NULL DEFAULT 0;
