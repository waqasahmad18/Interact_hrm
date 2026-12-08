-- Category-specific product specs (JSON) for Laptop / RAM / HDD / etc.

SET @db := DATABASE();

SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'inventory_items'
    AND COLUMN_NAME = 'specs'
);
SET @sql := IF(
  @col_exists = 0,
  'ALTER TABLE inventory_items ADD COLUMN specs TEXT NULL AFTER description',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
