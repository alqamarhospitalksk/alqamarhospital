-- Inventory items are either consumable (used up with the Consume action) or non-consumable (faulty / sell).
ALTER TABLE `inventory_items` ADD COLUMN `kind` VARCHAR(20) NOT NULL DEFAULT 'NON_CONSUMABLE';

-- The old "Disposable" and "Consumable" types become the consumable kind.
UPDATE `inventory_items` SET `kind` = 'CONSUMABLE' WHERE `category` IN ('DISPOSABLE', 'CONSUMABLE');
